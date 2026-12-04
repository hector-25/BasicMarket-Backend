'use strict';

const express = require('express');
const request = require('supertest');
const { createDashboard } = require('../gateway/dashboard');
const { createAuthorization } = require('../catalogo/authorization');

function setup(fetchImpl, timeoutMs = 100) {
  const app = express();
  const authorize = createAuthorization({ fetchImpl });
  app.get('/api/admin/dashboard', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); },
    authorize(['administrador']), createDashboard({ fetchImpl, timeoutMs }));
  return app;
}

const ok = (body) => ({ status: 200, json: async () => body });
const session = (rol = 'administrador') => ok({ usuario: { id: '1', rol } });

test('agrega únicamente fuentes completas y reenvía la sesión al Gateway', async () => {
  const calls = [];
  const fetchImpl = jest.fn(async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/api/auth/session')) return session();
    if (url.includes('incluir_inactivos')) return ok({ items: [{ id: '1' }, { id: '2' }] });
    if (url.includes('bajo=1')) return ok({ items: [{ id: '2', stockDisponible: 0 }] });
    if (url.endsWith('/api/admin/usuarios/resumen')) return ok({ total: 4 });
    if (url.endsWith('/api/pedidos/resumen')) return ok({ totalPedidos: 57 });
    if (url.endsWith('/api/pagos/resumen')) return ok({ pagosConfirmados: 3 });
    return ok({ items: [{ id: 'pedido-real' }] });
  });
  const response = await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia').set('Origin', 'https://ejemplo.invalid');
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body).toEqual({ productos: 2, usuarios: 4, pedidos: 57, pagosConfirmados: 3,
    pedidosRecientes: [{ id: 'pedido-real' }], stockBajo: [{ id: '2', stockDisponible: 0 }] });
  expect(calls.slice(1)).toHaveLength(6);
  for (const call of calls.slice(1)) {
    expect(call.init.headers.cookie).toBe('sesion=ficticia');
    expect(call.init.headers.origin).toBe('https://ejemplo.invalid');
    expect(call.init.redirect).toBe('error');
  }
});

test.each([null, -1, 1.5, '3', Number.MAX_SAFE_INTEGER + 1, {}, true])('rechaza conteos inválidos %p sin afectar otras fuentes', async (value) => {
  const fetchImpl = jest.fn(async (url) => {
    if (url.endsWith('/api/auth/session')) return session();
    if (url.endsWith('/api/admin/usuarios/resumen')) return ok({ total: value });
    if (url.endsWith('/api/pedidos/resumen')) return ok({ totalPedidos: value });
    if (url.endsWith('/api/pagos/resumen')) return ok({ pagosConfirmados: value });
    return ok({ items: [] });
  });
  const response = await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia');
  expect(response.body).toMatchObject({ usuarios: null, pedidos: null, pagosConfirmados: null, productos: 0 });
});

test('acepta cero y el entero seguro máximo; aísla errores HTTP y JSON', async () => {
  const fetchImpl = jest.fn(async (url) => {
    if (url.endsWith('/api/auth/session')) return session();
    if (url.endsWith('/api/admin/usuarios/resumen')) return ok({ total: 0 });
    if (url.endsWith('/api/pedidos/resumen')) return ok({ totalPedidos: Number.MAX_SAFE_INTEGER });
    if (url.endsWith('/api/pagos/resumen')) return { status: 503, json: async () => ({ pagosConfirmados: 99 }) };
    return ok({ items: [] });
  });
  const response = await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia');
  expect(response.body).toMatchObject({ usuarios: 0, pedidos: Number.MAX_SAFE_INTEGER, pagosConfirmados: null });
  fetchImpl.mockImplementation(async (url) => {
    if (url.endsWith('/api/auth/session')) return session();
    if (url.endsWith('/api/pagos/resumen')) return { status: 200, json: async () => { throw new Error('JSON'); } };
    return ok({ items: [] });
  });
  expect((await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia')).body.pagosConfirmados).toBeNull();
});

test('fallos, JSON inválido y timeout no se convierten en ceros o listas vacías', async () => {
  const fetchImpl = jest.fn(async (url) => {
    if (url.endsWith('/api/auth/session')) return session();
    if (url.includes('incluir_inactivos')) throw new Error('fallo');
    if (url.includes('bajo=1')) return ok({ items: [null] });
    return new Promise(() => {});
  });
  const response = await request(setup(fetchImpl, 20)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia');
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ productos: null, usuarios: null, pedidos: null, pagosConfirmados: null, pedidosRecientes: null, stockBajo: null });
});

test('una fuente vacía exitosa sí representa cero y listas vacías', async () => {
  const fetchImpl = jest.fn(async (url) => url.endsWith('/api/auth/session') ? session() : ok({ items: [] }));
  const response = await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia');
  expect(response.body).toMatchObject({ productos: 0, pedidosRecientes: [], stockBajo: [] });
});

test.each(['cajero', 'cliente', 'repartidor'])('deniega rol %s antes de consultar fuentes', async (rol) => {
  const fetchImpl = jest.fn(async () => session(rol));
  const response = await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia');
  expect(response.status).toBe(403);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('sin sesión deniega y si Auth falla responde 503', async () => {
  const fetchImpl = jest.fn(async () => { throw new Error('fallo'); });
  expect((await request(setup(fetchImpl)).get('/api/admin/dashboard')).status).toBe(401);
  expect((await request(setup(fetchImpl)).get('/api/admin/dashboard').set('Cookie', 'sesion=ficticia')).status).toBe(503);
});
