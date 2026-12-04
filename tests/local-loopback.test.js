'use strict';

const request = require('supertest');
const { createApp } = require('../autenticacion/app');
const { localModeEnabled, localClientIp, canonicalizeLocalIp } = require('../autenticacion/http/local-loopback');

test('solo habilita con ambos interruptores y desarrollo', () => {
  const enabled = { NODE_ENV: 'development', AUTH_RF01_ENABLED: 'true', AUTH_LOCAL_LOOPBACK_ONLY: 'true' };
  expect(localModeEnabled(enabled)).toBe(true);
  expect(localModeEnabled({ ...enabled, NODE_ENV: 'production' })).toBe(false);
  expect(localModeEnabled({ ...enabled, AUTH_RF01_ENABLED: 'false' })).toBe(false);
  expect(localModeEnabled({ ...enabled, AUTH_LOCAL_LOOPBACK_ONLY: 'false' })).toBe(false);
});

test('normaliza solo loopback y rechaza IP externa', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) expect(canonicalizeLocalIp(ip)).toBe('127.0.0.1');
  expect(() => canonicalizeLocalIp('192.0.2.5')).toThrow();
});

test('ignora cabeceras del navegador y usa el socket local compartido', async () => {
  const runtime = { login: jest.fn().mockResolvedValue({ status: 503, body: { error: 'Servicio no disponible' } }) };
  await request(createApp(undefined, runtime, localClientIp)).post('/api/auth/login')
    .set('X-Forwarded-For', '192.0.2.1').send({ correo: 'a@example.invalid', contrasena: 'ejemplo' }).expect(503);
  expect(runtime.login).toHaveBeenCalledWith(expect.objectContaining({ ip: '127.0.0.1' }));
});

test('verificación y recuperación siguen cerradas aun con runtime', async () => {
  const app = createApp(undefined, {});
  for (const path of ['/api/auth/email-verifications/confirm', '/api/auth/email-verifications/resend',
    '/api/auth/password-recovery/request', '/api/auth/password-recovery/confirm']) {
    await request(app).post(path).send({}).expect(503);
  }
});
