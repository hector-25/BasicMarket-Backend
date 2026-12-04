'use strict';

const request = require('supertest');
const { createCatalogPool } = require('../catalogo/database');
const { createApp } = require('../catalogo/app');

const validEnv = {
  CATALOGO_ENABLED: 'true', NODE_ENV: 'development', CATALOGO_DB_HOST: '127.0.0.1',
  CATALOGO_DB_USER: 'catalogo_test', CATALOGO_DB_PASSWORD: 'valor-ficticio',
  DB_USER: 'auth_test', DB_REGISTRATION_USER: 'registro_test', DB_PROVISION_USER: 'provision_test'
};

test('cuenta separada permite crear pool local de catálogo', () => {
  const pool = {};
  const createPool = jest.fn(() => pool);
  expect(createCatalogPool(validEnv, createPool)).toBe(pool);
  expect(createPool).toHaveBeenCalledWith(expect.objectContaining({
    host: '127.0.0.1', port: 3307, user: 'catalogo_test', database: 'basicmarket_catalogo_mvp'
  }));
});

test.each([
  { CATALOGO_DB_USER: 'root' }, { CATALOGO_DB_USER: 'ROOT' },
  { CATALOGO_DB_USER: 'auth_test' }, { CATALOGO_DB_USER: 'AUTH_TEST' },
  { CATALOGO_DB_USER: 'registro_test' }, { CATALOGO_DB_USER: 'provision_test' },
  { CATALOGO_DB_USER: ' catalogo_test' }, { CATALOGO_DB_USER: '' },
  { DB_USER: undefined }, { DB_USER: '' }, { DB_REGISTRATION_USER: ' ' },
  { CATALOGO_DB_HOST: 'localhost' }, { CATALOGO_DB_HOST: '192.0.2.1' },
  { NODE_ENV: 'production' }, { CATALOGO_ENABLED: 'false' }, { CATALOGO_DB_PASSWORD: ' ' }
])('configuración inválida no crea pool y mantiene cerrado el servicio: %j', async (overrides) => {
  const createPool = jest.fn();
  const pool = createCatalogPool({ ...validEnv, ...overrides }, createPool);
  expect(pool).toBeNull();
  expect(createPool).not.toHaveBeenCalled();
  const res = await request(createApp()).get('/api/catalogo/productos');
  expect(res.status).toBe(503);
});

test('cuentas opcionales vacías o ausentes no bloquean el pool', () => {
  const diagnostic = jest.fn();
  const pool = {};
  expect(createCatalogPool({ ...validEnv, DB_REGISTRATION_USER: '', DB_PROVISION_USER: undefined }, () => pool, diagnostic)).toBe(pool);
  expect(diagnostic).toHaveBeenCalledWith('CONFIG', 'AUTH_OPCIONAL_VACIO');
});
