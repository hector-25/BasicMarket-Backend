'use strict';

const { createOrderCore } = require('../pedidos/nucleo');
const { createOrderService } = require('../pedidos/servicio');

const order = '11111111-1111-4111-8111-111111111111';
const reserva = '22222222-2222-4222-8222-222222222222';
const admin = { id: '1', rol: 'administrador' };
const repartidor = { id: '5', rol: 'repartidor' };

function setup(options = {}) {
  const writes = [];
  const state = { estado: options.estado || 'confirmado', repartidorId: options.repartidorId || null, modalidad: options.modalidad || 'domicilio' };
  const conn = {
    beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql, args) => {
      if (sql.startsWith('SELECT estado,modalidad,CAST(repartidor_id AS CHAR) repartidorId')) {
        return [[{ estado: state.estado, modalidad: state.modalidad, repartidorId: state.repartidorId }]];
      }
      if (sql.startsWith('SELECT estado,CAST(cliente_id AS CHAR) clienteId,modalidad,metodo_pago metodoPago')) {
        return [[{ estado: state.estado, clienteId: '7', modalidad: state.modalidad, metodoPago: 'efectivo', repartidorId: state.repartidorId }]];
      }
      if (sql.startsWith('SELECT cobro_intento_id')) return [[{ intentoId: null, cobroEstado: null }]];
      if (sql.startsWith('SELECT reserva_id reservaId,estado FROM intentos_reserva')) return [[{ reservaId: reserva, estado: 'confirmado' }]];
      if (sql.startsWith('UPDATE pedidos SET repartidor_id')) { state.repartidorId = args[0]; writes.push({ sql, args }); return [{ affectedRows: 1 }]; }
      if (sql.startsWith('UPDATE pedidos SET estado')) { state.estado = args[0]; writes.push({ sql, args }); return [{ affectedRows: 1 }]; }
      writes.push({ sql, args }); return [{ affectedRows: 1 }];
    })
  };
  const pool = { getConnection: async () => conn, execute: conn.execute };
  const core = createOrderCore({ pool, catalog: async () => null, repartidores: options.repartidores !== false });
  return { core, conn, writes, state };
}

describe('RF-11 asignación de repartidor', () => {
  test('el administrador asigna y queda historial con responsable', async () => {
    const f = setup();
    const result = await f.core.asignarRepartidor(admin, order, '5', 'asignacion_inicial');
    expect(result).toEqual({ pedidoId: order, repartidorId: '5', anterior: null, repetido: false });
    expect(f.state.repartidorId).toBe('5');
    expect(f.writes.some((w) => w.sql.startsWith('INSERT INTO asignaciones_repartidor') && w.args[2] === '1')).toBe(true);
    expect(f.writes.some((w) => w.sql.startsWith('INSERT INTO historial_pedido') && w.args[2] === 'repartidor_asignado')).toBe(true);
  });

  test('reasignar conserva el repartidor anterior y repetir es idempotente', async () => {
    const f = setup({ repartidorId: '5' });
    await f.core.asignarRepartidor(admin, order, '6', 'reasignacion');
    expect(f.writes.find((w) => w.sql.startsWith('INSERT INTO asignaciones_repartidor')).args[3]).toBe('5');
    const again = await f.core.asignarRepartidor(admin, order, '6', 'reasignacion');
    expect(again.repetido).toBe(true);
  });

  test('rechaza roles, pedidos de retiro y estados no asignables', async () => {
    const f = setup();
    await expect(f.core.asignarRepartidor(repartidor, order, '5', 'x')).rejects.toMatchObject({ code: 'DENEGADO' });
    await expect(f.core.asignarRepartidor(admin, order, '5', '')).rejects.toMatchObject({ code: 'INVALIDO' });
    const retiro = setup({ modalidad: 'retiro' });
    await expect(retiro.core.asignarRepartidor(admin, order, '5', 'x')).rejects.toMatchObject({ code: 'TRANSICION' });
    const entregado = setup({ estado: 'entregado' });
    await expect(entregado.core.asignarRepartidor(admin, order, '5', 'x')).rejects.toMatchObject({ code: 'TRANSICION' });
  });

  test('sin la migración habilitada la asignación está cerrada', async () => {
    const f = setup({ repartidores: false });
    await expect(f.core.asignarRepartidor(admin, order, '5', 'x')).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  });
});

describe('RF-11 acciones del repartidor', () => {
  test('solo el repartidor asignado inicia reparto y confirma entrega', async () => {
    const f = setup({ estado: 'en_preparacion', repartidorId: '5' });
    expect((await f.core.transition(repartidor, order, 'reparto', 'salida')).estado).toBe('en_reparto');
    expect((await f.core.transition(repartidor, order, 'entregar', 'entregado')).estado).toBe('entregado');
    expect(f.state.estado).toBe('entregado');
  });

  test('un repartidor distinto o sin asignación no puede operar', async () => {
    const f = setup({ estado: 'en_preparacion', repartidorId: '5' });
    await expect(f.core.transition({ id: '6', rol: 'repartidor' }, order, 'reparto', 'x')).rejects.toMatchObject({ code: 'DENEGADO' });
    const none = setup({ estado: 'en_preparacion' });
    await expect(none.core.transition(repartidor, order, 'reparto', 'x')).rejects.toMatchObject({ code: 'DENEGADO' });
  });

  test('el repartidor no puede confirmar, preparar ni cancelar', async () => {
    const f = setup({ estado: 'pendiente_confirmacion', repartidorId: '5' });
    for (const action of ['confirmar', 'preparar', 'cancelar']) {
      await expect(f.core.transition(repartidor, order, action, 'x')).rejects.toMatchObject({ code: 'DENEGADO' });
    }
  });
});

describe('RF-11 servicio', () => {
  function service(overrides = {}) {
    const core = {
      readOrder: jest.fn(async () => ({ id: order, clienteId: '7', estado: 'en_preparacion', modalidad: 'domicilio', repartidorId: '5', reserva: { reservaId: reserva, estado: 'confirmado' } })),
      listOrders: jest.fn(async () => [{ id: order }]),
      asignarRepartidor: jest.fn(async () => ({ pedidoId: order, repartidorId: '5', anterior: null, repetido: false })),
      prepare: jest.fn(), transition: jest.fn()
    };
    const reservas = { crear: jest.fn(), confirmar: jest.fn(), consumir: jest.fn(), liberar: jest.fn() };
    return { service: createOrderService({ core, reservas, ...overrides }), core };
  }

  test('valida en Auth antes de asignar y rechaza cuentas no habilitadas', async () => {
    const ok = service({ repartidorClient: { habilitado: jest.fn(async () => ({ kind: 'ok', habilitado: true })) } });
    expect((await ok.service.asignar(admin, order, '5', 'x')).repartidorId).toBe('5');
    const disabled = service({ repartidorClient: { habilitado: jest.fn(async () => ({ kind: 'ok', habilitado: false })) } });
    await expect(disabled.service.asignar(admin, order, '5', 'x')).rejects.toMatchObject({ code: 'DENEGADO' });
    expect(disabled.core.asignarRepartidor).not.toHaveBeenCalled();
    const unknown = service({ repartidorClient: { habilitado: jest.fn(async () => ({ kind: 'unknown' })) } });
    await expect(unknown.service.asignar(admin, order, '5', 'x')).rejects.toMatchObject({ code: 'INCIERTO' });
  });

  test('el repartidor solo lista y lee pedidos propios', async () => {
    const f = service();
    await f.service.listar(repartidor);
    expect(f.core.listOrders).toHaveBeenCalledWith({ repartidorId: '5' });
    const own = await f.service.ver(repartidor, order);
    expect(own.id).toBe(order);
    f.core.readOrder.mockResolvedValueOnce({ id: order, clienteId: '7', modalidad: 'domicilio', repartidorId: '6', reserva: null });
    await expect(f.service.ver(repartidor, order)).rejects.toMatchObject({ code: 'DENEGADO' });
  });
});
