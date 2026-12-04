'use strict';

const request = require('supertest');
const { createApp } = require('../gateway/app');
const { createGatewayProxy } = require('../gateway/auth-proxy');

function response({ status = 200, body = '{}', cookies = [] } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' });
  headers.getSetCookie = () => cookies;
  return { status, text: async () => body, headers };
}

const env = { AUTH_ORIGIN: 'http://127.0.0.1:4001', WEB_ORIGIN: 'http://localhost:3000' };
const mobileEnv = { ...env, MOVIL_ORIGIN: 'basicmarket://movil' };

describe('proxy del Gateway hacia Autenticación', () => {
  it('reenvía cookies y Set-Cookie sin exponerlas en el cuerpo', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({
      status: 200, body: '{"usuario":{"rol":"administrador"}}',
      cookies: ['bm_access=token; Path=/; HttpOnly', 'bm_refresh=secreto; Path=/api/auth; HttpOnly']
    }));
    const app = createApp(undefined, createGatewayProxy({ env, fetchImpl }));
    const result = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', 'bm_csrf=abc')
      .send({ correo: 'ana@example.test', contrasena: 'Clave1234' })
      .expect(200);
    expect(result.body).toEqual({ usuario: { rol: 'administrador' } });
    expect(result.headers['set-cookie'].join(';')).toContain('bm_access=token');
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4001/api/auth/login', expect.objectContaining({
      method: 'POST', redirect: 'error'
    }));
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers.cookie).toBe('bm_csrf=abc');
  });

  it('rechaza orígenes ajenos sin contactar Autenticación', async () => {
    const fetchImpl = jest.fn();
    const app = createApp(undefined, createGatewayProxy({ env, fetchImpl }));
    await request(app)
      .post('/api/auth/login')
      .set('Origin', 'http://malicioso.test')
      .send({ correo: 'ana@example.test', contrasena: 'Clave1234' })
      .expect(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('acepta el origen de la app móvil y conserva cookie y CSRF', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({
      status: 200, body: '{"usuario":{"id":"3","rol":"cliente"}}',
      cookies: ['bm_access=token; Path=/; HttpOnly']
    }));
    const app = createApp(undefined, createGatewayProxy({ env: mobileEnv, fetchImpl }));
    const result = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'basicmarket://movil')
      .set('Cookie', 'bm_csrf=abc')
      .set('x-csrf-token', 'abc')
      .send({ correo: 'cliente@basicmarket.test', contrasena: 'Clave1234' })
      .expect(200);
    expect(result.body).toEqual({ usuario: { id: '3', rol: 'cliente' } });
    expect(result.headers['set-cookie'].join(';')).toContain('bm_access=token');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers.cookie).toBe('bm_csrf=abc');
    expect(init.headers['x-csrf-token']).toBe('abc');
  });

  it('rechaza el origen móvil si MOVIL_ORIGIN no está configurado', async () => {
    const fetchImpl = jest.fn();
    const app = createApp(undefined, createGatewayProxy({ env, fetchImpl }));
    await request(app)
      .post('/api/auth/login')
      .set('Origin', 'basicmarket://movil')
      .send({ correo: 'cliente@basicmarket.test', contrasena: 'Clave1234' })
      .expect(403);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('admite la lista de WEB_ORIGIN separada por comas', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({ status: 401, body: '{"error":"Credenciales inválidas"}' }));
    const app = createApp(undefined, createGatewayProxy({
      env: { ...env, WEB_ORIGIN: 'http://localhost:3000,http://127.0.0.1:3000' }, fetchImpl
    }));
    await request(app)
      .post('/api/auth/login')
      .set('Origin', 'http://127.0.0.1:3000')
      .send({ correo: 'ana@example.test', contrasena: 'Clave1234' })
      .expect(401);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('acepta la llamada servidor a servidor sin Origin y reenvía la sesión', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({
      status: 200, body: '{"usuario":{"id":"1","rol":"administrador"},"expiresAt":"2026-12-01T00:00:00.000Z"}'
    }));
    const app = createApp(undefined, createGatewayProxy({ env: mobileEnv, fetchImpl }));
    await request(app).get('/api/auth/session').set('Cookie', 'bm_access=token').expect(200);
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers.cookie).toBe('bm_access=token');
    expect(init.headers['x-csrf-token']).toBeUndefined();
  });

  it('propaga el 401 sin inventar sesión', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({ status: 401, body: '{"error":"Credenciales inválidas"}' }));
    const app = createApp(undefined, createGatewayProxy({ env, fetchImpl }));
    const result = await request(app).post('/api/auth/login').send({}).expect(401);
    expect(result.body).toEqual({ error: 'Credenciales inválidas' });
    expect(result.headers['set-cookie']).toBeUndefined();
  });

  it('responde 503 si Autenticación no está disponible', async () => {
    const app = createApp(undefined, createGatewayProxy({ env, fetchImpl: jest.fn().mockRejectedValue(new Error('caído')) }));
    const result = await request(app).get('/api/auth/session').expect(503);
    expect(result.body).toEqual({ error: 'Servicio no disponible' });
  });

  it('reenvía cookie y CSRF en logout', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({ status: 204, body: '', cookies: ['bm_access=; Path=/; Max-Age=0'] }));
    const app = createApp(undefined, createGatewayProxy({ env, fetchImpl }));
    await request(app)
      .post('/api/auth/logout')
      .set('Cookie', 'bm_access=token; bm_csrf=csrf')
      .set('x-csrf-token', 'csrf')
      .expect(204);
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers.cookie).toContain('bm_access=token');
    expect(init.headers['x-csrf-token']).toBe('csrf');
  });

  it('conserva cookie y CSRF en logout desde la app móvil', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response({ status: 204, body: '', cookies: ['bm_access=; Path=/; Max-Age=0'] }));
    const app = createApp(undefined, createGatewayProxy({ env: mobileEnv, fetchImpl }));
    await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'basicmarket://movil')
      .set('Cookie', 'bm_access=token; bm_csrf=csrf')
      .set('x-csrf-token', 'csrf')
      .expect(204);
    const init = fetchImpl.mock.calls[0][1];
    expect(init.headers.cookie).toBe('bm_access=token; bm_csrf=csrf');
    expect(init.headers['x-csrf-token']).toBe('csrf');
  });
});
