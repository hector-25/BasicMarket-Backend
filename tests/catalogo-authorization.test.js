'use strict';

const express = require('express');
const request = require('supertest');
const { createAuthorization } = require('../catalogo/authorization');

function appFor(fetchImpl) {
  const app = express();
  const authorize = createAuthorization({ fetchImpl, origins: ['http://localhost:3000'] });
  app.post('/test', authorize(['administrador'], true), (req, res) => res.json(req.catalogoActor));
  return app;
}
const token = 'a'.repeat(43);
const ok = (rol = 'administrador') => async () => ({ status: 200, json: async () => ({ usuario: { id: '7', rol } }) });
const send = (app) => request(app).post('/test').set('Cookie', `bm_access=example; bm_csrf=${token}`)
  .set('Origin', 'http://localhost:3000').set('x-csrf-token', token);

test('acepta sesión validada y usa exclusivamente su actor', async () => {
  const result = await send(appFor(ok())).set('x-user-id', '999').set('x-role', 'cajero');
  expect(result.status).toBe(200);
  expect(result.body).toEqual({ id: '7', rol: 'administrador' });
});
test('rechaza sin cookie o con sesión inválida', async () => {
  expect((await request(appFor(ok())).post('/test')).status).toBe(401);
  expect((await send(appFor(async () => ({ status: 401 })))).status).toBe(401);
});
test('rechaza rol insuficiente y origen o CSRF inválidos', async () => {
  expect((await send(appFor(ok('cajero')))).status).toBe(403);
  expect((await send(appFor(ok())).set('Origin', 'http://example.invalid')).status).toBe(403);
  expect((await send(appFor(ok())).set('x-csrf-token', 'bad')).status).toBe(403);
});
test('falla cerrado cuando Gateway no responde o entrega sesión malformada', async () => {
  expect((await send(appFor(async () => { throw new Error('offline'); }))).status).toBe(503);
  expect((await send(appFor(async () => ({ status: 200, json: async () => ({}) })))).status).toBe(503);
});
