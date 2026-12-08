'use strict';
const request = require('supertest');
const { cierreCandidato } = require('../pedidos/bloqueo-carrito-config');
const { createRepository } = require('../pedidos/repository');
const { createApp } = require('../pedidos/app');

test('flag ausente o false conserva legado; cualquier otra configuración cierra', () => {
  expect(cierreCandidato({})).toBe(false);
  expect(cierreCandidato({ RF03_BLOQUEO_CARRITO_CANDIDATO: 'false' })).toBe(false);
  for (const value of ['true', '', 'FALSE', 'invalido']) {
    expect(cierreCandidato({ RF03_BLOQUEO_CARRITO_CANDIDATO: value })).toBe(true);
  }
});

test('repositorio legado por defecto no consulta tabla candidata en ninguna mutación', async () => {
  const execute = jest.fn(async (sql) => {
    if (sql.includes('rf03_compra_carrito_activa')) throw new Error('tabla ausente');
    return [{ affectedRows: 1 }];
  });
  const conn = { execute, beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn() };
  const repo = createRepository({ execute, getConnection: async () => conn });
  await repo.add('1', '2', 1);
  expect(await repo.update('1', '2', 2)).toBe(true);
  expect(await repo.remove('1', '2')).toBe(true);
  await repo.clear('1');
  expect(execute.mock.calls.some(([sql]) => sql.includes('rf03_compra_carrito_activa'))).toBe(false);
});

test('con componentes cerrados las rutas no crean pedidos ni modifican carrito', async () => {
  const authorize = () => (req, res, next) => { req.catalogoActor = { id: '1', rol: 'cliente' }; next(); };
  const app = createApp({ repository: null, orders: null, catalog: async () => ({ stockDisponible: 10, precio: '1.00' }), authorize });
  for (const [method, path, body] of [
    ['post', '/api/pedidos/carrito/items', { productoId: '2', cantidad: 1 }],
    ['put', '/api/pedidos/carrito/items/2', { cantidad: 1 }],
    ['delete', '/api/pedidos/carrito/items/2', null], ['delete', '/api/pedidos/carrito', null],
    ['post', '/api/pedidos', {}]
  ]) {
    let call = request(app)[method](path);
    if (body) call = call.send(body);
    expect((await call).status).toBe(503);
  }
});
