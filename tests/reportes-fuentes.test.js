'use strict';
const request = require('supertest');
const express = require('express');
const { createServiceAuth } = require('../interno/servicio');
const catalogo = require('../catalogo/reporte-interno');
const pagos = require('../pagos/reporte-interno');

const key = 'k'.repeat(40);
function setup(router) { const app = express(); app.use(router); return app; }
test('inventario exige credencial interna y rechaza producto sin inventario', async () => {
  const auth = createServiceAuth({ key, service: 'reportes' });
  const pool = { execute: jest.fn(async () => [[{ id: '1', codigo: 'P', nombre: 'P', activo: 1, disponible: null, reservado: null }]]) };
  const app = setup(catalogo.createReporteInterno({ pool, serviceAuth: auth }));
  expect((await request(app).get('/reporte-inventario')).status).toBe(401);
  expect((await request(app).get('/reporte-inventario').set('x-service-token', auth.token())).status).toBe(503);
  pool.execute.mockResolvedValueOnce([[{ id: '1', codigo: 'P', nombre: 'P', activo: 1, stockMinimo: 3, disponible: 3, reservado: 2 }]]);
  const response = await request(app).get('/reporte-inventario').set('x-service-token', auth.token());
  expect(response.status).toBe(200); expect(response.body.items[0]).toMatchObject({ disponible: 3, reservado: 2, stockMinimo: 3, stockBajo: true });
});
test('pagos exige auditoría única y filtra por fecha de confirmación', async () => {
  const auth = createServiceAuth({ key, service: 'reportes' });
  const execute = jest.fn().mockResolvedValueOnce([[{ total: 1 }]]).mockResolvedValueOnce([[{ total: 0 }]]).mockResolvedValueOnce([[{ id: 'p', pedidoId: 'q', ventaId: null, metodo: 'efectivo', estado: 'pagado', importeCentavos: '680', confirmadoEn: '2026-01-01T06:00:00.000000Z' }]]);
  const connection = () => ({ execute, query: async () => {}, commit: async () => {}, release: () => {}, destroy: () => {} });
  const app = setup(pagos.createReporteInterno({ pool: { getConnection: async () => connection() }, serviceAuth: auth }));
  const path = '/api/interno/pagos/reporte?desde=2026-01-01&hasta=2026-01-01';
  expect((await request(app).get(path)).status).toBe(401);
  expect((await request(app).get(path).set('x-service-token', auth.token())).status).toBe(503);
  const response = await request(app).get(path).set('x-service-token', auth.token());
  expect(response.status).toBe(200); expect(response.body.items[0].importeCentavos).toBe('680');
  expect(execute.mock.calls[2][1]).toEqual(['2026-01-01 05:00:00', '2026-01-02 05:00:00', '2026-01-01 05:00:00', '2026-01-02 05:00:00']);
});
