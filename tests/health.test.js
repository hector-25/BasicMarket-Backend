'use strict';

const request = require('supertest');
const gateway = require('../gateway/app');
const auth = require('../autenticacion/app');

describe.each([[gateway, 'gateway'], [auth, 'autenticacion']])('%s', (app, service) => {
  test('health describe solo el proceso', async () => {
    const response = await request(app).get('/health').expect('Content-Type', /json/).expect(200);
    expect(response.body).toEqual({ status: 'ok', service });
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  test('login sin datos devuelve 400 genérico', async () => {
    const response = await request(app).post('/api/auth/login').expect(400);
    expect(response.body).toEqual({ error: 'Datos inválidos' });
  });

  test.each([['get', '/desconocido'], ['post', '/health']])(
    '%s %s devuelve 404 genérico', async (method, path) => {
      const response = await request(app)[method](path).expect('Content-Type', /json/).expect(404);
      expect(response.body).toEqual({ error: 'Ruta no encontrada' });
    }
  );

  test('las rutas del MVP responden 503 mientras la habilitación está cerrada', async () => {
    for (const path of [
      '/api/auth/refresh', '/api/auth/logout', '/api/auth/register',
      '/api/auth/email-verifications/confirm', '/api/auth/password-recovery/request'
    ]) {
      const response = await request(app).post(path).expect(503);
      expect(response.body).toEqual({ error: 'Servicio no disponible' });
    }
    const session = await request(app).get('/api/auth/session').expect(503);
    expect(session.body).toEqual({ error: 'Servicio no disponible' });
  });
});
