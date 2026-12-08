'use strict';
const request = require('supertest');
const { createApp } = require('./app');
const { createRf09InternoProxy } = require('./rf09-interno-proxy');
const clave = '22222222-2222-4222-8222-222222222222';
const valid = (v) => ({ valid: (token) => token === v });
test('autoriza únicamente emisor correcto y reenvía guardia a Pedidos', async () => {
  const fetchImpl = jest.fn(async () => ({ status: 503, text: async () => '{}' }));
  const proxy = createRf09InternoProxy({ pedidosAuth: valid('pedido'), pagosAuth: valid('pago'), fetchImpl });
  const app = createApp(undefined, null, null, null, null, null, null, null, null, proxy);
  const path = `/api/interno/pedidos/ventas-presenciales/${clave}/guardia`;
  expect((await request(app).get(path).set('x-service-token', 'pedido')).status).toBe(401);
  expect((await request(app).get(path).set('x-service-token', 'pago')).status).toBe(503);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[0][0]).toContain(`/api/pedidos/interno/ventas-presenciales/${clave}/guardia`);
});
test('sin proxy el Gateway falla cerrado', async () => {
  expect((await request(createApp()).post('/api/interno/pagos/ventas-presenciales').send({})).status).toBe(503);
});
test('limita Catálogo a Pedidos y lectura de pago a Catálogo', async () => {
  const fetchImpl = jest.fn(async () => ({ status: 503, text: async () => '{}' }));
  const proxy = createRf09InternoProxy({ pedidosAuth: valid('pedido'), pagosAuth: valid('pago'), catalogoAuth: valid('catalogo'), fetchImpl });
  const app = createApp(undefined, null, null, null, null, null, null, null, null, proxy);
  expect((await request(app).get(`/api/interno/catalogo/ventas-presenciales/${clave}`).set('x-service-token', 'pago')).status).toBe(401);
  expect((await request(app).get(`/api/interno/catalogo/ventas-presenciales/${clave}`).set('x-service-token', 'pedido')).status).toBe(503);
  expect(fetchImpl.mock.calls[0][0]).toContain(`/api/catalogo/interno/ventas-presenciales/${clave}`);
  expect((await request(app).get(`/api/interno/pagos/ventas-presenciales/${clave}`).set('x-service-token', 'catalogo')).status).toBe(503);
  expect((await request(app).post('/api/interno/pagos/ventas-presenciales').set('x-service-token', 'catalogo').send({})).status).toBe(401);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
