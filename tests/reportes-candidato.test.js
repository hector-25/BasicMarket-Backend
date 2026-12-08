'use strict';
const request = require('supertest');
const { createApp } = require('../reportes/app');
const { periodo } = require('../reportes/periodo');
const { csv } = require('../reportes/csv');
const { createAuditoria } = require('../reportes/auditoria');
const { createReportesPool } = require('../reportes/database');

const auth = (roles) => (req, res, next) => {
  const rol = req.get('x-test-rol');
  if (!rol) return res.status(401).end();
  if (!roles.includes(rol)) return res.status(403).end();
  req.catalogoActor = { id: '3', rol }; return next();
};
const data = { resumen: {}, ventas: { items: [] }, inventario: { items: [{ nombre: '=FORMULA' }] }, pedidos: { items: [] }, pagos: { items: [] }, cajas: { items: [] } };
const url = '/api/reportes?desde=2026-01-01&hasta=2026-01-31';

test('intervalo inclusivo Guayaquil y fechas inválidas', () => {
  expect(periodo({ desde: '2026-01-01', hasta: '2026-01-31' })).toMatchObject({ inicioUtc: '2026-01-01T05:00:00.000Z', finUtc: '2026-02-01T05:00:00.000Z' });
  for (const q of [{ desde: '2026-02-29', hasta: '2026-03-01' }, { desde: '2026-03-01', hasta: '2026-02-01' }, { desde: '2026-01-01', hasta: '2026-01-01', extra: 'x' }]) expect(periodo(q)).toBeNull();
});
test('solo administrador, filtros estrictos y auditoría obligatoria', async () => {
  const registrar = jest.fn(); const consultar = jest.fn(async () => data);
  const app = createApp({ authorize: auth, reportes: { consultar }, auditoria: { registrar } });
  expect((await request(app).get(url)).status).toBe(401);
  expect((await request(app).get(url).set('x-test-rol', 'cajero')).status).toBe(403);
  expect((await request(app).get('/api/reportes?desde=mal&hasta=2026-01-01').set('x-test-rol', 'administrador')).status).toBe(400);
  const result = await request(app).get(url).set('x-test-rol', 'administrador');
  expect(result.status).toBe(200); expect(result.body.inventario).toEqual(data.inventario);
  expect(registrar).toHaveBeenCalledWith({ actorId: '3', accion: 'consultar', desde: '2026-01-01', hasta: '2026-01-31' });
});
test('CSV con BOM, comillas y neutralización de fórmulas', async () => {
  expect(csv({ a: '  =1+1', b: '"x"', c: '@x' })).toContain('"\'  =1+1"');
  const app = createApp({ authorize: auth, reportes: { consultar: async () => data }, auditoria: { registrar: async () => {} } });
  const res = await request(app).get('/api/reportes/exportar?desde=2026-01-01&hasta=2026-01-31').set('x-test-rol', 'administrador');
  expect(res.status).toBe(200); expect(res.text.charCodeAt(0)).toBe(0xfeff); expect(res.text).toContain("'=FORMULA");
});
test('fallos de dependencia y auditoría cierran el servicio', async () => {
  for (const options of [{}, { reportes: { consultar: async () => { throw Error(); } }, auditoria: { registrar: async () => {} } }, { reportes: { consultar: async () => data }, auditoria: { registrar: async () => { throw Error(); } } }]) {
    expect((await request(createApp({ authorize: auth, ...options })).get(url).set('x-test-rol', 'administrador')).status).toBe(503);
  }
});
test('auditoría exige escritura efectiva', async () => {
  const execute = jest.fn(async () => [{ affectedRows: 0 }]);
  await expect(createAuditoria({ execute }).registrar({ actorId: '3', accion: 'consultar', desde: '2026-01-01', hasta: '2026-01-31' })).rejects.toThrow();
});
test('pool de reportes requiere cuenta dedicada y permanece cerrado por defecto', () => {
  const createPool = jest.fn((options) => options);
  expect(createReportesPool({}, createPool)).toBeNull();
  const env = { NODE_ENV: 'development', REPORTES_ENABLED: 'true', REPORTES_DB_HOST: '127.0.0.1', REPORTES_DB_USER: 'reportes_test', REPORTES_DB_PASSWORD: 'ficticia', PAGOS_DB_USER: 'reportes_test' };
  expect(createReportesPool(env, createPool)).toBeNull();
  env.PAGOS_DB_USER = 'pagos_test';
  expect(createReportesPool(env, createPool)).toMatchObject({ database: 'basicmarket_reportes_mvp', user: 'reportes_test' });
});
