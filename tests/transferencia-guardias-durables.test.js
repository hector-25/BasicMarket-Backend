'use strict';

const { createOrderCore } = require('../pedidos/nucleo');
const { createGuardiaCobro } = require('../catalogo/reservas/guardia-cobro');
const pedido = '11111111-1111-4111-8111-111111111111';
const clave = '22222222-2222-4222-8222-222222222222';
const reserva = '33333333-3333-4333-8333-333333333333';
const cliente = { id: '9', rol: 'cliente' };

function pedidosFixture(overrides = {}) {
  let row = { estado: 'pendiente_confirmacion', metodoPago: 'transferencia', clienteId: '9', totalCentavos: '250', intentoId: null, cobroEstado: null, cobroActorId: null, ...overrides };
  let queue = Promise.resolve(); const audit = [];
  const pool = { getConnection: async () => {
    let unlock, local, entries = [], released = false;
    const releaseLock = () => { if (unlock && !released) { released = true; unlock(); } };
    return {
      beginTransaction: async () => {},
      execute: async (sql, args) => {
        if (sql.startsWith('SET TRANSACTION')) return [[]];
        if (sql.includes('FROM pedidos WHERE id=? FOR UPDATE')) { const previous = queue; queue = new Promise((resolve) => { unlock = resolve; }); await previous; local = { ...row }; return [[local]]; }
        if (sql.startsWith('SELECT reserva_id')) return [[{ reservaId: reserva, estado: 'reservado' }]];
        if (sql.startsWith('UPDATE pedidos SET cobro_intento_id')) { Object.assign(local, { intentoId: args[0], cobroEstado: 'retenido', cobroActorId: args[1] }); return [{ affectedRows: 1 }]; }
        if (sql.startsWith('INSERT INTO historial_pedido')) { entries.push(args); return [{ affectedRows: 1 }]; }
        throw new Error('SQL inesperado');
      },
      commit: async () => { row = local; audit.push(...entries); releaseLock(); },
      rollback: async () => releaseLock(), release: () => {}, destroy: () => releaseLock()
    };
  } };
  return { core: createOrderCore({ pool, catalog: async () => null, barreraCobro: true }), audit };
}

function catalogoFixture(overrides = {}, commitError = false) {
  const queries = []; let inserted = 0; let destroyed = false;
  const row = { estado: 'reservada', metodo: 'transferencia', actorId: '9', vigente: 1, ...overrides };
  const conn = {
    beginTransaction: async () => {},
    execute: async (sql) => {
      queries.push(sql);
      if (sql.includes('vista_guardia')) return [[{ nombre: 'reservas_stock_guardia_cobro_bu' }]];
      if (sql.includes('FROM reservas_stock WHERE')) return [[row]];
      if (sql.startsWith('SELECT reserva_id')) return [[]];
      if (sql.startsWith('INSERT INTO')) { inserted++; return [{ affectedRows: 1 }]; }
      throw new Error('SQL inesperado');
    },
    commit: async () => { if (commitError) throw new Error('timeout'); }, rollback: async () => {},
    release: () => {}, destroy: () => { destroyed = true; }
  };
  return { guard: createGuardiaCobro({ pool: { getConnection: async () => conn } }), queries, inserted: () => inserted, destroyed: () => destroyed };
}

test('Pedidos serializa claves y recupera la misma, con auditoría única', async () => {
  const f = pedidosFixture();
  const other = '44444444-4444-4444-8444-444444444444';
  const results = await Promise.allSettled([f.core.retenerTransferencia(cliente, pedido, clave), f.core.retenerTransferencia(cliente, pedido, other)]);
  expect(results[0].value).toMatchObject({ estado: 'retenido', reservaId: reserva });
  expect(results[1].reason).toMatchObject({ code: 'CONFLICTO' });
  expect(await f.core.retenerTransferencia(cliente, pedido, clave)).toMatchObject({ repetido: true });
  expect(f.audit).toHaveLength(1);
});

test.each([
  [{ clienteId: '10' }, 'DENEGADO'], [{ metodoPago: 'efectivo' }, 'TRANSICION'],
  [{ estado: 'cancelado' }, 'TRANSICION'], [{ totalCentavos: '0' }, 'IMPORTE']
])('Pedidos rechaza estado incompatible %#', async (row, code) => {
  await expect(pedidosFixture(row).core.retenerTransferencia(cliente, pedido, clave)).rejects.toMatchObject({ code });
});

test('Catálogo bloquea reserva y comprueba vigencia por reloj MySQL', async () => {
  const f = catalogoFixture();
  expect(await f.guard.protegerTransferencia(reserva, '9')).toMatchObject({ protegida: true });
  const lock = f.queries.findIndex((sql) => sql.includes('FROM reservas_stock WHERE') && sql.includes('FOR UPDATE'));
  const clock = f.queries.findIndex((sql) => sql.includes('UTC_TIMESTAMP(6)'));
  expect(lock).toBeGreaterThanOrEqual(0);
  expect(clock).toBeGreaterThan(lock);
  expect(f.inserted()).toBe(1);
});

test.each([{ vigente: 0 }, { estado: 'liberada' }, { metodo: 'efectivo' }, { actorId: '10' }])('Catálogo no protege reserva incompatible %#', async (row) => {
  const f = catalogoFixture(row);
  await expect(f.guard.protegerTransferencia(reserva, '9')).rejects.toMatchObject({ code: 'RESERVA' });
  expect(f.inserted()).toBe(0);
});

test('commit incierto destruye conexión y no confirma resultado', async () => {
  const f = catalogoFixture({}, true);
  await expect(f.guard.protegerTransferencia(reserva, '9')).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(f.destroyed()).toBe(true);
});
