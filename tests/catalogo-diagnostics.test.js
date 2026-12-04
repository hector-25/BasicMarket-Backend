'use strict';

const request = require('supertest');
const express = require('express');
const { createDiagnostics } = require('../catalogo/diagnostics');
const { createCatalogPool } = require('../catalogo/database');
const { createApp } = require('../catalogo/app');
const { createAuthorization } = require('../catalogo/authorization');

const env = { NODE_ENV: 'development', CATALOGO_ENABLED: 'true', CATALOGO_DB_HOST: '127.0.0.1',
  CATALOGO_DB_USER: 'catalogo_test', CATALOGO_DB_PASSWORD: 'ficticio', DB_USER: 'auth_test' };

test.each([
  [{ CATALOGO_ENABLED: 'false' }, 'FLAG'], [{ CATALOGO_DB_HOST: 'localhost' }, 'HOST'],
  [{ DB_USER: '' }, 'DB_USER_AUSENTE'], [{ DB_USER: ' invalid' }, 'DB_USER_INVALIDO'],
  [{ CATALOGO_DB_USER: '' }, 'USUARIO_CATALOGO_INVALIDO'], [{ CATALOGO_DB_USER: 'root' }, 'USUARIO_ROOT'],
  [{ CATALOGO_DB_USER: 'AUTH_TEST' }, 'USUARIO_REUTILIZADO'],
  [{ CATALOGO_DB_PASSWORD: '' }, 'PASSWORD_AUSENTE'], [{ DB_PROVISION_USER: ' invalid' }, 'AUTH_OPCIONAL_INVALIDO']
])('diagnostica bloqueo de configuración sin valores', (change, code) => {
  const log = jest.fn();
  expect(createCatalogPool({ ...env, ...change }, jest.fn(), createDiagnostics(env, log))).toBeNull();
  expect(log).toHaveBeenCalledWith(`[Catálogo RF-02] categoria=CONFIG codigo=${code}`);
});

test('diagnostica repositorio y errores MySQL sin exponer detalles HTTP ni datos arbitrarios', async () => {
  const log = jest.fn();
  const diagnostic = createDiagnostics(env, log);
  const missing = await request(createApp({ diagnostic })).get('/api/catalogo/categorias');
  expect(missing.status).toBe(503);
  expect(log).toHaveBeenCalledWith('[Catálogo RF-02] categoria=REPOSITORIO codigo=NO_INICIALIZADO');
  const repository = { categories: async () => { throw Object.assign(new Error('dato privado'), { code: 'ER_NO_SUCH_TABLE' }); } };
  const response = await request(createApp({ repository, diagnostic })).get('/api/catalogo/categorias');
  expect(response.body).toEqual({ error: 'Servicio no disponible' });
  expect(log).toHaveBeenCalledWith('[Catálogo RF-02] categoria=MYSQL codigo=ER_NO_SUCH_TABLE');
  diagnostic('MYSQL', 'dato privado');
  expect(log).toHaveBeenLastCalledWith('[Catálogo RF-02] categoria=MYSQL codigo=SIN_CODIGO');
  expect(JSON.stringify(log.mock.calls)).not.toContain('dato privado');
});

test('diagnostica dependencia de sesión solo en desarrollo y mantiene cierre', async () => {
  const log = jest.fn();
  const diagnostic = createDiagnostics(env, log);
  const app = express();
  const authorize = createAuthorization({ diagnostic, fetchImpl: async () => { throw new Error('dato privado'); } });
  app.get('/', authorize(['administrador']), (req, res) => res.sendStatus(200));
  expect((await request(app).get('/').set('Cookie', 'x=ficticio')).status).toBe(503);
  expect(log).toHaveBeenCalledWith('[Catálogo RF-02] categoria=SESION codigo=DEPENDENCIA');
  createDiagnostics({ NODE_ENV: 'production' }, log)('MYSQL', 'ER_NO_SUCH_TABLE');
  expect(log).toHaveBeenCalledTimes(1);
});
