'use strict';

const request = require('supertest');
const auth = require('../autenticacion/app');
const gateway = require('../gateway/app');
const { createLogin } = require('../autenticacion/services/login');
const { authOrigin, login: httpLogin } = require('../gateway/auth-client');

const input = { correo: ' Alias+uno@Ejemplo.test ', contrasena: 'x' };
const user = { verificado: true, habilitado: true, rol: 'administrador', hash: 'hash-simulado' };
function setup(overrides = {}) {
  const repository = { findByEmail: jest.fn().mockResolvedValue(user), ...overrides.repository };
  const passwordVerifier = { verify: jest.fn().mockResolvedValue(true), ...overrides.passwordVerifier };
  const sessionIssuer = { issue: jest.fn().mockResolvedValue({ token: 'sesion-simulada' }), ...overrides.sessionIssuer };
  const service = createLogin({ repository, passwordVerifier, sessionIssuer });
  const authApp = auth.createApp(service);
  const transport = jest.fn(async body => {
    const response = await request(authApp).post('/api/auth/login').send(body);
    return { status: response.status, body: response.body };
  });
  return { app: gateway.createApp(transport), repository, passwordVerifier, sessionIssuer, transport };
}

test.each(['administrador', 'cajero'])('login simulado %s atraviesa gateway y auth', async rol => {
  const s = setup({ repository: { findByEmail: jest.fn().mockResolvedValue({ ...user, rol }) } });
  const result = await request(s.app).post('/api/auth/login').send(input).expect(200);
  expect(result.body).toEqual({ token: 'sesion-simulada' });
  expect(s.repository.findByEmail).toHaveBeenCalledWith('alias+uno@ejemplo.test');
  expect(s.passwordVerifier.verify).toHaveBeenCalledWith('x', 'hash-simulado');
  expect(s.sessionIssuer.issue).toHaveBeenCalledTimes(1);
});

test.each([
  ['usuario ausente', null, true],
  ['sin verificar', { ...user, verificado: false }, true],
  ['inhabilitado', { ...user, habilitado: false }, true],
  ['cliente', { ...user, rol: 'cliente' }, true],
  ['repartidor', { ...user, rol: 'repartidor' }, true],
  ['contraseña incorrecta', user, false]
])('%s produce respuesta idéntica', async (_, found, valid) => {
  const s = setup({ repository: { findByEmail: jest.fn().mockResolvedValue(found) }, passwordVerifier: { verify: jest.fn().mockResolvedValue(valid) } });
  const result = await request(s.app).post('/api/auth/login').send(input).expect(401);
  expect(result.body).toEqual({ error: 'Credenciales inválidas' });
  expect(s.sessionIssuer.issue).not.toHaveBeenCalled();
});

test.each([{}, { ...input, correo: 'invalido' }, { ...input, contrasena: '' }, { ...input, contrasena: 'á'.repeat(37) }, { ...input, extra: true }])('entrada inválida: %j', async body => {
  const s = setup();
  const result = await request(s.app).post('/api/auth/login').send(body).expect(400);
  expect(result.body).toEqual({ error: 'Datos inválidos' });
  expect(s.transport).not.toHaveBeenCalled();
  await request(auth.createApp(createLogin({}))).post('/api/auth/login').send(body).expect(400);
});

test('JSON malformado es 400 genérico en ambos procesos', async () => {
  for (const app of [gateway, auth]) {
    const response = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{').expect(400);
    expect(response.body).toEqual({ error: 'Datos inválidos' });
  }
});

test.each(['repository', 'passwordVerifier', 'sessionIssuer'])('fallo %s devuelve 503 genérico', async dependency => {
  const method = { repository: 'findByEmail', passwordVerifier: 'verify', sessionIssuer: 'issue' }[dependency];
  const s = setup({ [dependency]: { [method]: jest.fn().mockRejectedValue(new Error('detalle privado')) } });
  const response = await request(s.app).post('/api/auth/login').send(input).expect(503);
  expect(response.body).toEqual({ error: 'Servicio no disponible' });
});

test('servicio real falla cerrado para datos plausibles sin sesión', async () => {
  const result = await request(auth).post('/api/auth/login').send(input).expect(503);
  expect(result.body).toEqual({ error: 'Servicio no disponible' });
  expect(result.headers['set-cookie']).toBeUndefined();
});

test('fallo del transporte retorna 503', async () => {
  const app = gateway.createApp(async () => { throw new Error('detalle privado'); });
  const result = await request(app).post('/api/auth/login').send(input).expect(503);
  expect(result.body).toEqual({ error: 'Servicio no disponible' });
});

test.each(['http://localhost:4001', 'http://127.0.0.2:4001', 'https://127.0.0.1', 'http://127.0.0.1:65536', 'http://127.0.0.1/a', 'http://127.0.0.1@evil.test'])('origen rechazado %s', origin => {
  expect(() => authOrigin(origin)).toThrow();
});

test('transporte usa fetch simulado, timeout y rechaza redirecciones', async () => {
  const original = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({ status: 503, json: async () => ({ error: 'Servicio no disponible' }) });
  try {
    const result = await httpLogin(input);
    expect(result.status).toBe(503);
    expect(global.fetch).toHaveBeenCalledWith(expect.stringMatching(/^http:\/\/127\.0\.0\.1:4001/), expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) }));
  } finally { global.fetch = original; }
});

test.each([
  [200, 503, { error: 'Servicio no disponible' }],
  [400, 400, { error: 'Datos inválidos' }],
  [401, 401, { error: 'Credenciales inválidas' }],
  [503, 503, { error: 'Servicio no disponible' }],
  [500, 503, { error: 'Servicio no disponible' }]
])('transporte descarta cuerpo ascendente %i y responde %i', async (upstreamStatus, expectedStatus, expectedBody) => {
  const original = global.fetch;
  const json = jest.fn().mockResolvedValue({ token: 'simulado', error: 'detalle interno', correo: input.correo });
  global.fetch = jest.fn().mockResolvedValue({ status: upstreamStatus, json });
  try {
    const response = await request(gateway).post('/api/auth/login').send(input).expect(expectedStatus);
    expect(response.body).toEqual(expectedBody);
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(json).not.toHaveBeenCalled();
  } finally { global.fetch = original; }
});

test('fallo fetch devuelve 503 sin detalles', async () => {
  const original = global.fetch;
  global.fetch = jest.fn().mockRejectedValue(new Error('detalle interno'));
  try {
    const response = await request(gateway).post('/api/auth/login').send(input).expect(503);
    expect(response.body).toEqual({ error: 'Servicio no disponible' });
  } finally { global.fetch = original; }
});
