'use strict';

const request = require('supertest');
const { createApp } = require('./app');
const { createRepository } = require('./repository');
const { createAuthorization } = require('../catalogo/authorization');

function appFor(rol, repository) {
  const authorize = createAuthorization({ fetchImpl: async () => ({
    status: 200, json: async () => ({ usuario: { id: '7', rol } })
  }) });
  return createApp({ repository, authorize });
}

describe('Resumen administrativo de pedidos', () => {
  test.each([['0', 0], ['42', 42], ['9007199254740991', Number.MAX_SAFE_INTEGER]])('consulta COUNT completo %s', async (value, expected) => {
    const pool = { execute: jest.fn(async () => [[{ total: value }]]) };
    const response = await request(appFor('administrador', createRepository(pool)))
      .get('/api/pedidos/resumen').set('Cookie', 'sesion=ficticia');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ totalPedidos: expected });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(pool.execute).toHaveBeenCalledWith('SELECT CAST(COUNT(*) AS CHAR) total FROM pedidos', []);
  });

  test.each(['cliente', 'cajero', 'repartidor'])('deniega a %s sin consultar', async (rol) => {
    const repository = { contarPedidos: jest.fn() };
    const response = await request(appFor(rol, repository)).get('/api/pedidos/resumen').set('Cookie', 'sesion=ficticia');
    expect(response.status).toBe(403);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(repository.contarPedidos).not.toHaveBeenCalled();
  });

  test('sin sesión responde 401', async () => {
    const response = await request(appFor('administrador', {})).get('/api/pedidos/resumen');
    expect(response.status).toBe(401);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test.each([undefined, [], [{ total: '9007199254740992' }], [{ total: '-1' }], [{ total: null }]])('falla cerrado ante resultado inválido', async (rows) => {
    const pool = { execute: jest.fn(async () => [rows]) };
    const response = await request(appFor('administrador', createRepository(pool)))
      .get('/api/pedidos/resumen').set('Cookie', 'sesion=ficticia');
    expect(response.status).toBe(503);
  });

  test('falla cerrado si la base de datos no está disponible', async () => {
    const pool = { execute: jest.fn(async () => { throw new Error('no disponible'); }) };
    const response = await request(appFor('administrador', createRepository(pool)))
      .get('/api/pedidos/resumen').set('Cookie', 'sesion=ficticia');
    expect(response.status).toBe(503);
    expect(response.body).not.toHaveProperty('totalPedidos');
  });
});
