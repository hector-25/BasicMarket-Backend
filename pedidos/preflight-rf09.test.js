'use strict';
const { createPreflightRf09 } = require('./preflight-rf09');
function pool() {
  return { execute: jest.fn(async (sql) => {
    if (sql.includes('rf09_guardia_ventas')) return [[{ nombre: 'rf09_venta_bi' }, { nombre: 'rf09_venta_bu' }]];
    if (sql.includes('information_schema')) return [[{ nonUnique: 0, columnName: 'cajero_abierto' }]];
    return [[]];
  }) };
}
test('acepta solo vistas, índice y columnas consultables', async () => {
  const db = pool(); expect(await createPreflightRf09({ pool: db })()).toBe(true);
  expect(db.execute).toHaveBeenCalledTimes(5);
});
test.each(['guardia', 'indice', 'esquema'])('falla cerrado si falta %s', async (missing) => {
  const db = pool(); const original = db.execute.getMockImplementation();
  db.execute.mockImplementation(async (sql, args) => {
    if (missing === 'guardia' && sql.includes('rf09_guardia_ventas')) return [[]];
    if (missing === 'indice' && sql.includes('information_schema')) return [[]];
    if (missing === 'esquema' && sql.includes('evidencia_pago')) throw new Error('missing');
    return original(sql, args);
  });
  expect(await createPreflightRf09({ pool: db })()).toBe(false);
});
