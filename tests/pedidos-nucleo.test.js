'use strict';
const { createOrderCore } = require('../pedidos/nucleo');

const order = '11111111-1111-4111-8111-111111111111';
const reservation = '22222222-2222-4222-8222-222222222222';
const key = '33333333-3333-4333-8333-333333333333';
const actor = { id: '9', rol: 'cliente' };
const input = { clave: key, modalidad: 'domicilio', direccion: 'Calle 1', metodoPago: 'efectivo', cupon: null };

function setup(options = {}) {
  const writes = [];
  const conn = { beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql, args) => {
      if (sql.startsWith('SELECT id,solicitud_hash')) return [options.existing || []];
      if (sql.startsWith('SELECT cliente_id FROM carritos')) return [[{ cliente_id: '9' }]];
      if (sql.startsWith('SELECT pedido_id pedidoId FROM rf03_compra_carrito_activa')) {
        if (options.sinEsquema) throw Object.assign(new Error('tabla ausente'), { code: 'ER_NO_SUCH_TABLE' });
        return [options.activa ? [{ pedidoId: options.activa }] : []];
      }
      if (sql.startsWith('SELECT CAST(producto_id')) return [[{ productoId: '1', cantidad: 3 }]];
      if (sql.startsWith('SELECT CAST(tarifa')) return [[{ tarifa: '150' }]];
      if (sql.startsWith('SELECT CAST(id AS CHAR)')) return [options.coupon ? [options.coupon] : []];
      if (sql.startsWith('SELECT pedido_id FROM cupon_usos')) return [options.used ? [{ pedido_id: order }] : []];
      if (sql.startsWith('SELECT r.estado')) return [[{ estado: options.status || 'preparado', cliente_id: '9' }]];
      writes.push({ sql, args }); return [{ affectedRows: 1 }];
    }) };
  const catalog = jest.fn(async () => ({ id: '1', nombre: 'Arroz', precio: '0.10', stockDisponible: 3, activo: true }));
  let seq = 0;
  const pool = { getConnection: async () => conn, execute: conn.execute };
  const core = createOrderCore({ pool, catalog, bloqueoCarrito: options.bloqueoCarrito !== false,
    uuid: () => [order, reservation][seq++ % 2] });
  return { core, conn, writes, catalog };
}

test('prepara snapshots y auditoría con centavos exactos en una transacción', async () => {
  const f = setup();
  expect(await f.core.prepare(actor, input)).toEqual({ pedidoId: order, repetido: false, estado: 'pendiente_reconciliacion' });
  expect(f.conn.commit).toHaveBeenCalled();
  expect(f.writes.find((v) => v.sql.startsWith('INSERT INTO pedidos')).args.slice(-4)).toEqual(['30','0','150','180']);
  expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO pedido_items') && v.args[4] === '10')).toBe(true);
  expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO intentos_reserva'))).toBe(true);
  expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO rf03_compra_carrito_activa') && v.args[1] === order)).toBe(true);
  expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO historial_pedido'))).toBe(true);
});
test('preparación con otra compra activa o sin esquema no crea pedidos', async () => {
  for (const [opts, code] of [[{ activa: order }, 'CONFLICTO'], [{ sinEsquema: true }, 'ER_NO_SUCH_TABLE']]) {
    const f = setup(opts);
    await expect(f.core.prepare(actor, input)).rejects.toMatchObject({ code });
    expect(f.conn.rollback).toHaveBeenCalled();
    expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO pedidos'))).toBe(false);
  }
});
test('modo legado prepara sin consultar ni insertar en tabla candidata', async () => {
  const f = setup({ bloqueoCarrito: false, sinEsquema: true });
  await expect(f.core.prepare(actor, input)).resolves.toMatchObject({ repetido: false });
  expect(f.conn.execute.mock.calls.some(([sql]) => sql.includes('rf03_compra_carrito_activa'))).toBe(false);
});
test('cupón válido se registra y descuento redondea medio centavo hacia arriba', async () => {
  const coupon = { id: '7', porcentaje: 100, activo: 1, vigente: 1 };
  const f = setup({ coupon });
  await f.core.prepare(actor, { ...input, cupon: 'PROMO' });
  expect(f.writes.find((v) => v.sql.startsWith('INSERT INTO pedidos')).args.slice(-4)).toEqual(['30','30','150','150']);
  const used = setup({ coupon, used: true });
  await expect(used.core.prepare(actor, { ...input, cupon: 'PROMO' })).rejects.toMatchObject({ code: 'CUPON' });
  const fractional = setup({ coupon: { ...coupon, porcentaje: 1 } });
  await fractional.core.prepare(actor, { ...input, cupon: 'PROMO' });
  expect(fractional.writes.find((v) => v.sql.startsWith('INSERT INTO pedidos')).args.slice(-4)).toEqual(['30','0','150','180']);
});
test('rol, entrada y productos inválidos fallan sin emitir', async () => {
  const f = setup();
  await expect(f.core.prepare({ id: '9', rol: 'cajero' }, input)).rejects.toMatchObject({ code: 'DENEGADO' });
  await expect(f.core.prepare(actor, { ...input, precio: '0' })).rejects.toMatchObject({ code: 'INVALIDO' });
  f.catalog.mockResolvedValue(null);
  await expect(f.core.prepare(actor, input)).rejects.toMatchObject({ code: 'STOCK' });
  expect(f.conn.beginTransaction).not.toHaveBeenCalled();
});
test('timeout incierto se registra sin confirmar ni liberar; transición exige actor válido', async () => {
  const f = setup();
  expect(await f.core.markUncertain(reservation)).toBe(true);
  expect(f.writes.some((v) => v.sql.includes("estado='incierto'"))).toBe(true);
  await expect(f.core.transition()).rejects.toMatchObject({ code: 'DENEGADO' });
});
test('commit incierto destruye conexión sin afirmar éxito', async () => {
  const f = setup(); f.conn.commit.mockRejectedValue(new Error('fallo'));
  await expect(f.core.prepare(actor, input)).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  expect(f.conn.destroy).toHaveBeenCalled();
  expect(f.conn.rollback).not.toHaveBeenCalled();
});
test('idempotencia conserva hash y rechaza otra intención con la misma clave', async () => {
  const first = setup();
  await first.core.prepare(actor, input);
  const hash = first.writes.find((v) => v.sql.startsWith('INSERT INTO pedidos')).args[3];
  const retry = setup({ existing: [{ id: order, solicitud_hash: hash }] });
  expect(await retry.core.prepare(actor, input)).toEqual({ pedidoId: order, repetido: true, estado: 'pendiente_reconciliacion' });
  expect(retry.catalog).not.toHaveBeenCalled();
  await expect(retry.core.prepare(actor, { ...input, direccion: 'Otra' })).rejects.toMatchObject({ code: 'CONFLICTO' });
});
test('tarifa configurable solo por administrador y auditada', async () => {
  const f = setup();
  await expect(f.core.changeDeliveryFee(actor, '200', 'Cambio')).rejects.toMatchObject({ code: 'DENEGADO' });
  expect(await f.core.changeDeliveryFee({ id: '10', rol: 'administrador' }, '200', 'Cambio autorizado')).toEqual({ tarifaCentavos: '200' });
  expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO auditoria_configuracion_pedidos'))).toBe(true);
});
test('cupón inactivo o vencido falla cerrado', async () => {
  for (const coupon of [{ id: '7', porcentaje: 20, activo: 0, vigente: 1 },
    { id: '7', porcentaje: 20, activo: 1, vigente: 0 }]) {
    const f = setup({ coupon });
    await expect(f.core.prepare(actor, { ...input, cupon: 'PROMO' })).rejects.toMatchObject({ code: 'CUPON' });
    expect(f.conn.rollback).toHaveBeenCalled();
    expect(f.writes.some((v) => v.sql.startsWith('INSERT INTO pedidos'))).toBe(false);
  }
});
test('vigencia acepta exclusivamente 1 o cadena 1 de mysql2', async () => {
  for (const vigente of [1, '1']) {
    const f = setup({ coupon: { id: '7', porcentaje: 100, activo: 1, vigente } });
    await expect(f.core.prepare(actor, { ...input, cupon: 'PROMO' })).resolves.toMatchObject({ repetido: false });
  }
  for (const vigente of [0, '0', true, 2, '01', null]) {
    const f = setup({ coupon: { id: '7', porcentaje: 100, activo: 1, vigente } });
    await expect(f.core.prepare(actor, { ...input, cupon: 'PROMO' })).rejects.toMatchObject({ code: 'CUPON' });
  }
});
test('consulta de Catálogo termina antes de abrir la transacción', async () => {
  const f = setup();
  f.catalog.mockImplementation(async () => {
    expect(f.conn.beginTransaction).not.toHaveBeenCalled();
    return { id: '1', nombre: 'Arroz', precio: '0.10', stockDisponible: 3, activo: true };
  });
  await f.core.prepare(actor, input);
});
test('carrito cambiado durante consulta de catálogo no se persiste', async () => {
  const f = setup();
  const original = f.conn.execute;
  let reads = 0;
  original.mockImplementation(async (sql) => {
    if (sql.startsWith('SELECT id,solicitud_hash') || sql.startsWith('SELECT pedido_id FROM cupon_usos')) return [[]];
    if (sql.startsWith('SELECT CAST(producto_id')) return [[{ productoId: '1', cantidad: ++reads === 1 ? 3 : 2 }]];
    if (sql.startsWith('SELECT cliente_id FROM carritos')) return [[{ cliente_id: '9' }]];
    if (sql.startsWith('SELECT pedido_id pedidoId FROM rf03_compra_carrito_activa')) return [[]];
    return [{ affectedRows: 1 }];
  });
  await expect(f.core.prepare(actor, input)).rejects.toMatchObject({ code: 'CARRITO_CAMBIADO' });
  expect(f.conn.rollback).toHaveBeenCalled();
  expect(original.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO pedidos'))).toBe(false);
});
test('medio centavo se redondea hacia arriba con enteros exactos', async () => {
  const f = setup({ coupon: { id: '7', porcentaje: 5, activo: 1, vigente: '1' } });
  f.catalog.mockResolvedValue({ id: '1', nombre: 'Arroz', precio: '0.10', stockDisponible: 3, activo: true });
  // Una unidad de diez centavos al 5 % produce medio centavo.
  const original = f.conn.execute;
  original.mockImplementation(async (sql, args) => {
    if (sql.startsWith('SELECT CAST(producto_id')) return [[{ productoId: '1', cantidad: 1 }]];
    if (sql.startsWith('SELECT CAST(tarifa')) return [[{ tarifa: '0' }]];
    if (sql.startsWith('SELECT CAST(id AS CHAR)')) return [[{ id: '7', porcentaje: 5, activo: 1, vigente: '1' }]];
    if (sql.startsWith('SELECT id,solicitud_hash') || sql.startsWith('SELECT pedido_id FROM cupon_usos')) return [[]];
    if (sql.startsWith('SELECT cliente_id FROM carritos')) return [[{ cliente_id: '9' }]];
    if (sql.startsWith('SELECT pedido_id pedidoId FROM rf03_compra_carrito_activa')) return [[]];
    return [{ affectedRows: 1 }];
  });
  await f.core.prepare(actor, { ...input, modalidad: 'retiro', direccion: null, cupon: 'PROMO' });
  expect(f.writes).toEqual([]); // El mock anterior devuelve resultados pero no captura escrituras.
  const insert = original.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO pedidos'));
  expect(insert[1].slice(-4)).toEqual(['10', '1', '0', '9']);
});
