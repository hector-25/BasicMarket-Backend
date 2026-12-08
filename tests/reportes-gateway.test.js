'use strict';
const request = require('supertest');
const { createApp } = require('../gateway/app');
const { createReportesProxy } = require('../gateway/reportes-proxy');

function setup(rol = 'administrador', fallar = false) {
  const fetchImpl = jest.fn(async (url) => {
    if (url.includes('/api/auth/session')) return { status: 200, json: async () => ({ usuario: { id: '1', rol } }) };
    if (fallar) throw new Error('no disponible');
    return { status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => '{"ok":true}' };
  });
  const proxy = createReportesProxy({ fetchImpl });
  return { app: createApp(undefined, null, null, null, null, null, null, null, null, null, null, null, null, proxy), fetchImpl };
}
test('Gateway permite solo administrador y conserva filtros', async () => {
  const { app, fetchImpl } = setup();
  const path = '/api/reportes?desde=2026-01-01&hasta=2026-01-31';
  expect((await request(app).get(path)).status).toBe(401);
  expect((await request(app).get(path).set('Cookie', 'sesion=ficticia')).status).toBe(200);
  expect(fetchImpl.mock.calls[1][0]).toBe(`http://127.0.0.1:4006${path}`);
  expect((await request(setup('cajero').app).get(path).set('Cookie', 'sesion=ficticia')).status).toBe(403);
});
test('Gateway rechaza rutas no previstas y falla cerrado', async () => {
  expect((await request(setup().app).get('/api/reportes/otra').set('Cookie', 'sesion=ficticia')).status).toBe(503);
  expect((await request(setup('administrador', true).app).get('/api/reportes').set('Cookie', 'sesion=ficticia')).status).toBe(503);
});
