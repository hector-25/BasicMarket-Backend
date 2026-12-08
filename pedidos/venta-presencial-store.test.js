'use strict';
const { createVentaPreparacionStore } = require('./venta-presencial-store');
const clave = '22222222-2222-4222-8222-222222222222';
const cajaId = '11111111-1111-4111-8111-111111111111';
const ventaId = '33333333-3333-4333-8333-333333333333';
const input = { actor: { id: '7', rol: 'cajero' }, clave, hash: Buffer.alloc(32), solicitud: { cajaId, items: [], efectivoRecibidoCentavos: '200' }, cotizacion: { totalCentavos: '100', items: [] } };
function fixture({ owner = '7', failCommit = false } = {}) {
  const c = { beginTransaction: jest.fn(), commit: jest.fn(async () => { if (failCommit) throw new Error(); }), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql) => {
      if (sql.startsWith('SELECT CAST(cajero_id')) return [[{ cajeroId: owner, estado: 'abierta' }]];
      if (sql.startsWith('INSERT INTO')) return [{ affectedRows: 1 }];
      throw new Error('unexpected');
    }) };
  return { c, store: createVentaPreparacionStore({ pool: { getConnection: async () => c }, uuid: () => ventaId }) };
}
test('prepara intención y auditoría bajo bloqueo de caja en una transacción', async () => {
  const { c, store } = fixture();
  expect(await store.preparar(input)).toEqual({ operacion: { clave, tipo: 'venta', estado: 'pendiente' } });
  const sql = c.execute.mock.calls.map(([s]) => s);
  expect(sql.find((s) => s.includes('FROM rf09_cajas'))).toContain('FOR UPDATE');
  expect(sql.some((s) => s.startsWith('INSERT INTO rf09_auditoria_venta'))).toBe(true);
  expect(c.commit).toHaveBeenCalledTimes(1);
});
test('caja ajena revierte y no inserta venta', async () => {
  const { c, store } = fixture({ owner: '8' });
  await expect(store.preparar(input)).rejects.toMatchObject({ code: 'DENEGADO' });
  expect(c.rollback).toHaveBeenCalled();
  expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO rf09_ventas'))).toBe(false);
});
test('commit incierto destruye conexión y no declara éxito', async () => {
  const { c, store } = fixture({ failCommit: true });
  await expect(store.preparar(input)).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(c.destroy).toHaveBeenCalled();
});
