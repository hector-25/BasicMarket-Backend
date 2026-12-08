'use strict';

const { createOrderCore } = require('../pedidos/nucleo');
const orderId = '11111111-1111-4111-8111-111111111111';
const intentoId = '22222222-2222-4222-8222-222222222222';
const otro = '33333333-3333-4333-8333-333333333333';
const admin = { id: '10', rol: 'administrador' };
const cliente = { id: '9', rol: 'cliente' };

// Simula el bloqueo por fila y rollback, no reemplaza una prueba de InnoDB.
function fixture({ commitUnknown = false, estado = 'confirmado', modalidad = 'retiro' } = {}) {
  let state = { estado, metodoPago: 'efectivo', totalCentavos: '250', clienteId: '9', modalidad, intentoId: null, cobroEstado: null, cobroActorId: null };
  let queue = Promise.resolve();
  const audit = [];
  const pool = { getConnection: async () => {
    let unlock, local, localAudit = [];
    return {
      beginTransaction: async () => {},
      execute: async (sql, args) => {
        if (sql.startsWith('SET TRANSACTION')) return [[]];
        if (sql.includes('FROM pedidos WHERE id=? FOR UPDATE')) {
          const previous = queue; queue = new Promise((resolve) => { unlock = resolve; });
          await previous; local = { ...state }; return [[{ ...local }]];
        }
        if (sql.startsWith('SELECT cobro_intento_id')) return [[{ ...local }]];
        if (sql.startsWith('SELECT estado FROM intentos_reserva')) return [[{ estado: 'confirmado' }]];
        if (sql.startsWith('SELECT reserva_id')) return [[{ reservaId: otro, estado: 'confirmado' }]];
        if (sql.startsWith('UPDATE pedidos SET cobro_intento_id')) {
          Object.assign(local, { intentoId: args[0], cobroEstado: 'retenido', cobroActorId: args[1] }); return [{ affectedRows: 1 }];
        }
        if (sql.startsWith('UPDATE pedidos SET cobro_estado')) { local.cobroEstado = sql.includes("'pagado'") ? 'pagado' : 'incierto'; return [{ affectedRows: 1 }]; }
        if (sql.startsWith('UPDATE pedidos SET estado')) { local.estado = args[0]; return [{ affectedRows: 1 }]; }
        if (sql.startsWith('INSERT INTO historial_pedido')) { localAudit.push(args); return [{ affectedRows: 1 }]; }
        throw new Error(`SQL inesperado: ${sql}`);
      },
      commit: async () => {
        if (local) state = local;
        audit.push(...localAudit);
        if (unlock) unlock();
        if (commitUnknown) { commitUnknown = false; throw new Error('respuesta perdida'); }
      },
      rollback: async () => { if (unlock) unlock(); }, release: () => {}, destroy: () => { if (unlock) unlock(); }
    };
  } };
  return { core: createOrderCore({ pool, catalog: async () => null, barreraCobro: true }), state: () => state, audit };
}

test('adquisición serializada contra cancelación: una sola operación prospera', async () => {
  const f = fixture();
  const [a, b] = await Promise.allSettled([
    f.core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro'),
    f.core.transition(cliente, orderId, 'cancelar', 'solicitud')
  ]);
  expect(a.status).toBe('fulfilled');
  expect(a.value).toMatchObject({ estado: 'retenido', totalCentavos: '250' });
  expect(b.reason).toMatchObject({ code: 'CANCELACION_BLOQUEADA' });
  expect(f.state().estado).toBe('confirmado');
  expect(f.audit).toHaveLength(1);
});

test('cancelación previa impide adquirir una barrera', async () => {
  const f = fixture();
  await f.core.transition(cliente, orderId, 'cancelar', 'solicitud');
  await expect(f.core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro')).rejects.toMatchObject({ code: 'TRANSICION' });
});

test('claves competidoras: una retiene, otra queda excluida; reintento recupera', async () => {
  const f = fixture();
  const results = await Promise.allSettled([intentoId, otro].map((id) => f.core.barreraPago(admin, orderId, id, 'adquirir', 'cobro')));
  expect(results.map((x) => x.status)).toEqual(['fulfilled', 'rejected']);
  expect(results[1].reason).toMatchObject({ code: 'CONFLICTO' });
  expect(await f.core.barreraPago(admin, orderId, intentoId, 'consultar', 'reconciliar')).toMatchObject({ estado: 'retenido', repetido: true });
  expect(f.audit).toHaveLength(1);
});

test('incertidumbre es durable, idempotente y no libera para cancelar ni entregar', async () => {
  const f = fixture();
  await f.core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro');
  await f.core.barreraPago(admin, orderId, intentoId, 'incierto', 'resultado desconocido');
  expect(await f.core.barreraPago(admin, orderId, intentoId, 'incierto', 'reintento')).toMatchObject({ estado: 'incierto', repetido: true });
  await expect(f.core.transition(admin, orderId, 'cancelar', 'solicitud')).rejects.toMatchObject({ code: 'CANCELACION_BLOQUEADA' });
  await expect(f.core.transition(admin, orderId, 'entregar', 'solicitud')).rejects.toMatchObject({ code: 'PAGO_PENDIENTE' });
  expect(f.audit).toHaveLength(2);
});

test('commit incierto se resuelve consultando la misma identidad sin soltar exclusión', async () => {
  const f = fixture({ commitUnknown: true });
  await expect(f.core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro')).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  expect(await f.core.barreraPago(admin, orderId, intentoId, 'consultar', 'recuperacion')).toMatchObject({ estado: 'retenido', repetido: true });
  await expect(f.core.transition(cliente, orderId, 'cancelar', 'solicitud')).rejects.toMatchObject({ code: 'CANCELACION_BLOQUEADA' });
  expect(f.audit).toHaveLength(1);
});

test('registro definitivo es idempotente y bloquea cancelación pero no entrega', async () => {
  const f = fixture();
  await f.core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro');
  await f.core.barreraPago(admin, orderId, intentoId, 'incierto', 'verificacion pendiente');
  expect(await f.core.barreraPago(admin, orderId, intentoId, 'registrar', 'cobro verificado')).toMatchObject({ estado: 'pagado', repetido: false });
  expect(await f.core.barreraPago(admin, orderId, intentoId, 'registrar', 'reintento')).toMatchObject({ estado: 'pagado', repetido: true });
  await expect(f.core.barreraPago(admin, orderId, intentoId, 'incierto', 'reintento')).rejects.toMatchObject({ code: 'TRANSICION' });
  await expect(f.core.barreraPago(admin, orderId, otro, 'adquirir', 'otro cobro')).rejects.toMatchObject({ code: 'CONFLICTO' });
  await expect(f.core.transition(cliente, orderId, 'cancelar', 'solicitud')).rejects.toMatchObject({ code: 'CANCELACION_BLOQUEADA' });
  await f.core.transition(admin, orderId, 'preparar', 'preparar');
  await f.core.transition(admin, orderId, 'listo', 'listo');
  await expect(f.core.transition(admin, orderId, 'entregar', 'entrega')).resolves.toMatchObject({ estado: 'entregado' });
  expect(f.audit.filter((a) => a[2] === 'cobro_registrado')).toHaveLength(1);
});

test('cobro durante reparto permite entregar una vez confirmado', async () => {
  const f = fixture({ estado: 'en_reparto', modalidad: 'domicilio' });
  await expect(f.core.transition(admin, orderId, 'entregar', 'pendiente')).rejects.toMatchObject({ code: 'PAGO_PENDIENTE' });
  await f.core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro');
  await f.core.barreraPago(admin, orderId, intentoId, 'registrar', 'cobro verificado');
  await expect(f.core.transition(admin, orderId, 'entregar', 'entrega')).resolves.toMatchObject({ estado: 'entregado' });
  expect(f.audit.filter((a) => a[2] === 'cobro_registrado')).toHaveLength(1);
});

test('solo administrador y entradas válidas; deshabilitada por defecto', async () => {
  const f = fixture();
  await expect(f.core.barreraPago(cliente, orderId, intentoId, 'adquirir', 'cobro')).rejects.toMatchObject({ code: 'DENEGADO' });
  await expect(f.core.barreraPago(admin, orderId, 'incorrecto', 'adquirir', 'cobro')).rejects.toMatchObject({ code: 'INVALIDO' });
  const core = createOrderCore({ pool: { getConnection: () => { throw new Error('no debe conectar'); } }, catalog: async () => null });
  await expect(core.barreraPago(admin, orderId, intentoId, 'adquirir', 'cobro')).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
});
