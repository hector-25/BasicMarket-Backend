'use strict';
const express = require('express');
const request = require('supertest');
const { createServiceAuth } = require('../interno/servicio');
const { createReportesInternoProxy } = require('../gateway/reportes-interno-proxy');

test('puerta interna valida identidad y fechas y reenvía exclusivamente las fuentes previstas', async () => {
  const serviceAuth = createServiceAuth({ key: 'x'.repeat(40), service: 'reportes' });
  const fetchImpl = jest.fn(async () => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => '{"items":[]}' }));
  const app = express().use('/api/interno', createReportesInternoProxy({ serviceAuth, fetchImpl }));
  const path = '/api/interno/reportes/pagos?desde=2026-01-01&hasta=2026-01-31';
  await request(app).get(path).expect(401);
  await request(app).get('/api/interno/reportes/pagos?desde=mal&hasta=2026-01-31').set('x-service-token', serviceAuth.token()).expect(400);
  await request(app).get(path).set('x-service-token', serviceAuth.token()).expect(200);
  expect(fetchImpl.mock.calls[0][0]).toBe('http://127.0.0.1:4004/api/interno/pagos/reporte?desde=2026-01-01&hasta=2026-01-31');
  await request(app).get('/api/interno/reportes/no-previsto').set('x-service-token', serviceAuth.token()).expect(503);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('puerta interna falla cerrada ante dependencias caídas o respuesta no JSON', async () => {
  const serviceAuth = createServiceAuth({ key: 'x'.repeat(40), service: 'reportes' });
  for (const fetchImpl of [async () => { throw Error('caída'); }, async () => ({ headers: new Headers({ 'content-type': 'text/html' }) })]) {
    const app = express().use('/api/interno', createReportesInternoProxy({ serviceAuth, fetchImpl }));
    await request(app).get('/api/interno/reportes/catalogo/inventario').set('x-service-token', serviceAuth.token()).expect(503);
  }
});
test('acepta 100 UUID codificados y rechaza URL excesiva', async () => {
  const serviceAuth = createServiceAuth({ key: 'x'.repeat(40), service: 'reportes' });
  const fetchImpl = jest.fn(async () => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), text: async () => '{}' }));
  const app = express().use('/api/interno', createReportesInternoProxy({ serviceAuth, fetchImpl }));
  const ids = Array.from({ length: 100 }, (_, i) => `00000000-0000-4000-8000-${i.toString(16).padStart(12, '0')}`);
  await request(app).get(`/api/interno/reportes/pedidos/lookup?${new URLSearchParams({ ids: ids.join(',') })}`).set('x-service-token', serviceAuth.token()).expect(200);
  await request(app).get(`/api/interno/reportes/pedidos/lookup?ids=${'a'.repeat(4100)}`).set('x-service-token', serviceAuth.token()).expect(414);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
