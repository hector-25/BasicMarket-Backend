'use strict';

const request = require('supertest');
const { createApp } = require('../pedidos/app');
const { createAuthorization } = require('../catalogo/authorization');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createApp: createGateway } = require('../gateway/app');

const csrf = 'b'.repeat(43);
const cookie = `bm_access=example; bm_csrf=${csrf}`;
const origin = 'http://localhost:3000';
const id = '11111111-1111-4111-8111-111111111111';
const routes = [
  ['post', '/api/pedidos/cotizaciones'],
  ['post', `/api/pedidos/cotizaciones/${id}/aprobar`],
  ['get', `/api/pedidos/intentos/${id}`]
];
function setup(role = 'cliente') {
  const authorize = createAuthorization({ origins: [origin], fetchImpl: async () => ({
    status: 200, json: async () => ({ usuario: { id: '7', rol: role } })
  }) });
  return createApp({ authorize });
}
function send(app, method, path) {
  return request(app)[method](path).set('Cookie', cookie).set('Origin', origin).set('x-csrf-token', csrf);
}

test.each(routes)('%s %s permanece cerrado para cliente y sin almacenamiento', async (method, path) => {
  const response = await send(setup(), method, path);
  expect(response.status).toBe(503);
  expect(response.headers['cache-control']).toBe('no-store');
});
test.each(routes)('%s %s rechaza sesión ausente y rol ajeno', async (method, path) => {
  expect((await request(setup())[method](path)).status).toBe(401);
  expect((await send(setup('cajero'), method, path)).status).toBe(403);
});
test('mutaciones exigen CSRF antes de la barrera cerrada', async () => {
  expect((await request(setup()).post('/api/pedidos/cotizaciones').set('Cookie', cookie).send({})).status).toBe(403);
});
test.each(routes)('Gateway %s %s exige cliente y no propaga identidad externa', async (method, path) => {
  const fetchImpl = jest.fn(async (url, init) => url.endsWith('/api/auth/session')
    ? { status: 200, json: async () => ({ usuario: { id: '7', rol: 'cliente' } }) }
    : { status: 503, text: async () => { expect(init.headers['x-user-id']).toBeUndefined(); return '{"error":"Servicio no disponible"}'; } });
  const gateway = createGateway(undefined, null, null, createPedidosProxy({ origins: [origin], fetchImpl }));
  expect((await request(gateway)[method](path)).status).toBe(401);
  expect((await send(gateway, method, path).set('x-user-id', '999')).status).toBe(503);
  expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining(path), expect.any(Object));
});
