'use strict';

const request = require('supertest');
const { createApp } = require('../autenticacion/app');

test('no atribuye al cliente la IP del Gateway ni cabeceras manipulables', async () => {
  const runtime = { login: jest.fn().mockResolvedValue({ status: 503, body: { error: 'Servicio no disponible' } }) };
  await request(createApp(undefined, runtime)).post('/api/auth/login')
    .set('X-Forwarded-For', '192.0.2.8').send({ correo: 'a@example.invalid', contrasena: 'ejemplo' }).expect(503);
  expect(runtime.login).toHaveBeenCalledWith(expect.objectContaining({ ip: null }));
});

test('rechaza un resolvedor de IP que no sea función', () => {
  expect(() => createApp(undefined, null, '127.0.0.1')).toThrow();
});
