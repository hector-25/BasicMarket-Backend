'use strict';
const request = require('supertest');
const { createApp } = require('../pedidos/app');
const { createAuthorization } = require('../catalogo/authorization');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createApp: gateway } = require('../gateway/app');
const { createRepository } = require('../pedidos/repository');
const { createCatalogClient } = require('../pedidos/catalogo-client');

const csrf = 'b'.repeat(43);
const cookie = `bm_access=example; bm_csrf=${csrf}`;
const product = { id: '1', nombre: 'Arroz', activo: true, precio: '0.10', stockDisponible: 3 };
function setup(role = 'cliente') {
  const authorize = createAuthorization({ origins: ['http://localhost:3000'], fetchImpl: async () => ({
    status: 200, json: async () => ({ usuario: { id: '7', rol: role } })
  }) });
  const repository = { list: jest.fn(async () => [{ productoId: '1', cantidad: 3 }]), add: jest.fn(),
    update: jest.fn(async () => true), remove: jest.fn(async () => true), clear: jest.fn() };
  const catalog = jest.fn(async () => product);
  return { app: createApp({ repository, catalog, authorize }), repository, catalog };
}
const write = (app, method, path) => request(app)[method](path).set('Cookie', cookie)
  .set('Origin', 'http://localhost:3000').set('x-csrf-token', csrf);

test('carrito usa identidad verificada, precios vigentes y centavos exactos', async () => {
  const { app, repository } = setup();
  const response = await request(app).get('/api/pedidos/carrito').set('Cookie', cookie).set('x-user-id', '999');
  expect(response.status).toBe(200);
  expect(response.body.subtotalCentavos).toBe('30');
  expect(repository.list).toHaveBeenCalledWith('7');
  expect((await write(app, 'post', '/api/pedidos/carrito/items').send({ productoId: '1', cantidad: 2 })).status).toBe(204);
  expect(repository.add).toHaveBeenCalledWith('7', '1', 2);
  expect((await write(app, 'put', '/api/pedidos/carrito/items/1').send({ cantidad: 2 })).status).toBe(204);
  expect((await write(app, 'delete', '/api/pedidos/carrito/items/1')).status).toBe(204);
  expect((await write(app, 'delete', '/api/pedidos/carrito')).status).toBe(204);
  expect(repository.clear).toHaveBeenCalledWith('7');
});
test('rechaza roles, CSRF, stock y datos arbitrarios', async () => {
  const { app, repository, catalog } = setup();
  expect((await request(app).get('/api/pedidos/carrito')).status).toBe(401);
  expect((await request(setup('cajero').app).get('/api/pedidos/carrito').set('Cookie', cookie)).status).toBe(403);
  expect((await write(app, 'post', '/api/pedidos/carrito/items').set('Origin', 'http://example.invalid').send({ productoId: '1', cantidad: 1 })).status).toBe(403);
  expect((await write(app, 'post', '/api/pedidos/carrito/items').send({ productoId: '1', cantidad: 1, precio: '0' })).status).toBe(400);
  expect((await write(app, 'post', '/api/pedidos/carrito/items').send({ productoId: '1', cantidad: 4 })).status).toBe(409);
  catalog.mockResolvedValue(null);
  expect((await write(app, 'post', '/api/pedidos/carrito/items').send({ productoId: '1', cantidad: 1 })).status).toBe(409);
  expect(repository.add).not.toHaveBeenCalled();
});
test('fallos de catálogo se cierran y pedidos permanecen indisponibles', async () => {
  const { app, catalog } = setup(); catalog.mockRejectedValue(new Error('privado'));
  expect((await request(app).get('/api/pedidos/carrito').set('Cookie', cookie)).status).toBe(503);
  expect((await request(app).post('/api/pedidos').send({})).status).toBe(503);
  expect((await request(app).post('/api/pedidos/carrito/cupon').send({})).status).toBe(503);
});
test('Gateway filtra identidad inyectada y protege mutaciones', async () => {
  const fetchImpl = jest.fn(async (url, init) => url.includes('/api/auth/session')
    ? { status: 200, json: async () => ({ usuario: { id: '7', rol: 'cliente' } }) }
    : { status: 204, text: async () => { expect(init.headers['x-user-id']).toBeUndefined(); return ''; } });
  const proxy = createPedidosProxy({ fetchImpl, origins: ['http://localhost:3000'] });
  const app = gateway(undefined, null, null, proxy);
  expect((await write(app, 'post', '/api/pedidos/carrito/items').set('x-user-id', '999').send({ productoId: '1', cantidad: 1 })).status).toBe(204);
  // La ruta de pedidos ya existe en el borde, pero sin sesión no se reenvía.
  expect((await request(app).post('/api/pedidos').send({})).status).toBe(401);
  const forwarded = await write(app, 'post', '/api/pedidos').send({ clave: 'x' });
  expect(forwarded.status).toBe(204);
  expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining('/api/pedidos'), expect.any(Object));
});
test('cliente de catálogo rechaza respuestas inválidas y servicios caídos', async () => {
  const client = createCatalogClient({ fetchImpl: async () => ({ status: 200, json: async () => ({ item: product }) }) });
  expect(await client('1')).toEqual(product);
  const failed = createCatalogClient({ fetchImpl: async () => ({ status: 503 }) });
  await expect(failed('1')).rejects.toThrow();
});
test('inserción transaccional destruye conexión ante commit incierto', async () => {
  const conn = { beginTransaction: jest.fn(), execute: jest.fn(async (sql) => {
    if (sql.startsWith('SELECT cliente_id')) return [[{ cliente_id: '7' }]];
    if (sql.startsWith('SELECT pedido_id')) return [[]];
    return [{ affectedRows: 1 }];
  }), commit: jest.fn(async () => { throw new Error(); }),
    rollback: jest.fn(), release: jest.fn(), destroy: jest.fn() };
  const repo = createRepository({ getConnection: async () => conn });
  await expect(repo.add('7', '1', 1)).rejects.toThrow();
  expect(conn.destroy).toHaveBeenCalled();
  expect(conn.rollback).not.toHaveBeenCalled();
});
