'use strict';

const { createVentaPresencialMysql } = require('./venta-presencial-mysql');
const { createVentaPresencial } = require('./venta-presencial');
const id = 'a0000000-0000-4000-8000-000000000000';
function driver(options = {}) {
  const calls = []; const events = [];
  const conn = {
    beginTransaction: async () => events.push('begin'),
    commit: async () => { events.push('commit'); if (options.commit) throw Error('commit'); },
    rollback: async () => events.push('rollback'), release: () => events.push('release'), destroy: () => events.push('destroy'),
    execute: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('vista_guardia_cobro')) return [options.missingGuard ? [] : [{ nombre: 'reservas_stock_guardia_cobro_bu' }]];
      if (sql.includes('vista_guardia_venta_presencial')) return [options.missingPresencialGuard ? [] : [{ nombre: 'reservas_venta_presencial_guardia_bu' }]];
      if (sql.includes('SELECT estado,motivo')) return [[{ estado: options.consumed ? 'consumida' : 'reservada', motivo: 'venta_presencial', actorId: options.owner || '1', resultado: JSON.stringify({ id, estado: options.consumed ? 'consumida' : 'reservada' }) }]];
      if (sql.startsWith('SELECT reserva_id')) return [options.protected && !(options.mismatch && sql.includes('reservas_venta_presencial_guardia')) ? [{ reserva_id: id, actorId: options.actorMismatch ? '2' : '1' }] : []];
      if (sql.includes('CASE WHEN estado')) return [[{ vigente: options.expired ? 0 : 1 }]];
      if (sql.startsWith('SELECT CAST(producto_id')) return [[{ productoId: '1', cantidad: 1 }, { productoId: '2', cantidad: 1 }]];
      if (sql.startsWith('SELECT id FROM productos')) return [[{ id: 1 }]];
      if (sql.startsWith('SELECT disponible,reservado')) return [[{ disponible: 0, reservado: options.stock === false ? 0 : 1 }]];
      return [{ affectedRows: 1 }];
    }
  };
  return { pool: { getConnection: async () => conn }, calls, events };
}
const pago = { consultar: async () => ({ clave: id, reservaId: id, estado: 'pagado', irreversible: true }) };
test('protección comprueba trigger, toma lock y usa reloj DB antes de insertar', async () => {
  const d = driver(); const service = createVentaPresencial({ store: createVentaPresencialMysql(d.pool), pagos: pago });
  await expect(service.proteger(id, '1')).resolves.toEqual({ id, protegida: true });
  expect(d.calls.findIndex((x) => x.sql.includes('FOR UPDATE'))).toBeLessThan(d.calls.findIndex((x) => x.sql.includes('UTC_TIMESTAMP(6) THEN')));
  expect(d.calls.some((x) => x.sql.startsWith('INSERT INTO reservas_stock_guardia_cobro'))).toBe(true);
  expect(d.calls.some((x) => x.sql.startsWith('INSERT INTO reservas_venta_presencial_guardia'))).toBe(true);
  expect(d.events).toEqual(['begin', 'commit', 'release']);
});
test('consumo bloquea en orden y audita en una transacción', async () => {
  const d = driver({ protected: true }); const service = createVentaPresencial({ store: createVentaPresencialMysql(d.pool), pagos: pago });
  await expect(service.consumir(id, '1')).resolves.toMatchObject({ id, estado: 'consumida' });
  expect(d.calls.filter((x) => x.sql.startsWith('SELECT id FROM productos')).map((x) => x.params[0])).toEqual(['1', '2']);
  expect(d.calls.filter((x) => x.sql.startsWith('INSERT INTO auditoria'))).toHaveLength(2);
  expect(d.calls.findIndex((x) => x.sql.startsWith('INSERT INTO reservas_venta_presencial_pago_verificado'))).toBeLessThan(d.calls.findIndex((x) => x.sql.startsWith('UPDATE reservas_stock SET')));
});
test.each([{ missingGuard: true }, { missingPresencialGuard: true }, { expired: true }, { protected: true, mismatch: true }, { protected: true, actorMismatch: true }, { protected: true, stock: false }])('garantía ausente falla cerrada %p', async (options) => {
  const d = driver(options); const service = createVentaPresencial({ store: createVentaPresencialMysql(d.pool), pagos: pago });
  await expect(options.stock === false ? service.consumir(id, '1') : service.proteger(id, '1')).rejects.toThrow();
  expect(d.events).toEqual(['begin', 'rollback', 'release']);
});
test('commit incierto destruye conexión y no afirma éxito', async () => {
  const d = driver({ commit: true }); const service = createVentaPresencial({ store: createVentaPresencialMysql(d.pool), pagos: pago });
  await expect(service.proteger(id, '1')).rejects.toMatchObject({ code: 'COMMIT_INCIERTO' });
  expect(d.events).toEqual(['begin', 'commit', 'destroy']);
});
test.each([{ protected: false }, { protected: true }, { protected: true, consumed: true }])('otro actor no reutiliza reserva ni marcador %p', async (options) => {
  const d = driver(options); const service = createVentaPresencial({ store: createVentaPresencialMysql(d.pool), pagos: pago });
  const action = options.consumed ? service.consumir(id, '2') : service.proteger(id, '2');
  await expect(action).rejects.toMatchObject({ code: 'DENEGADO' });
  expect(d.calls.some((x) => /^(INSERT|UPDATE)/.test(x.sql))).toBe(false);
  expect(d.events).toEqual(['begin', 'rollback', 'release']);
});
test.each([false, true])('actor del marcador inconsistente falla también al consumir (consumida=%p)', async (consumed) => {
  const d = driver({ protected: true, actorMismatch: true, consumed });
  const service = createVentaPresencial({ store: createVentaPresencialMysql(d.pool), pagos: pago });
  await expect(service.consumir(id, '1')).rejects.toMatchObject({ code: 'INTEGRIDAD' });
  expect(d.calls.some((x) => /^(INSERT|UPDATE)/.test(x.sql))).toBe(false);
});
