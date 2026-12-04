'use strict';

jest.mock('../autenticacion/repositories/attempts-transactional', () => ({
  createTransactionalAttempts: jest.fn(() => ({ kind: 'attempts' }))
}));
jest.mock('../autenticacion/repositories/verified-session-transactional', () => ({
  createVerifiedSessionTransaction: jest.fn(() => ({ kind: 'session' }))
}));
jest.mock('../autenticacion/repositories/rotation-transactional', () => ({
  createTransactionalRotation: jest.fn(() => ({ rotate: jest.fn() }))
}));
jest.mock('../autenticacion/services/transactional-login', () => ({
  createTransactionalLogin: jest.fn()
}));

const { createTransactionalLogin } = require('../autenticacion/services/transactional-login');
const { createTransactionalRuntime } = require('../autenticacion/services/transactional-runtime');
const { createSessionAccessToken } = require('../autenticacion/services/access-token');

const time = Date.parse('2026-01-01T00:00:00Z');
const expiry = new Date(time + 60000);
const sid = 'ab'.repeat(16);
const tokenFactory = () => createSessionAccessToken({ key: Buffer.alloc(32, 9),
  issuer: 'test', audience: 'test', now: () => time });

function setup(login) {
  createTransactionalLogin.mockReturnValue(login);
  const tokens = tokenFactory();
  const sessions = { revokeSession: jest.fn().mockResolvedValue(undefined) };
  const flow = createTransactionalRuntime({ manager: { run: jest.fn() }, attemptsKey: Buffer.alloc(32, 1),
    passwordVerifier: { verify: jest.fn() }, tokens, sessions, canonicalizeIp: ip => ip, now: () => time });
  return { flow, tokens, sessions };
}

test('adapta login confirmado y JWT ligado a la sesión', async () => {
  const login = jest.fn().mockResolvedValue({ status: 200, body: { sessionId: sid, userId: '7',
    role: 'cajero', renewal: 'a'.repeat(43), expiresAt: expiry } });
  const { flow, tokens } = setup(login);
  const result = await flow.login({ correo: 'test@example.invalid', contrasena: 'test' }, { ip: '127.0.0.1' });
  expect(result.status).toBe(200);
  expect(tokens.verifyForSession(result.body.token, expiry).sid).toBe(sid);
  expect(result.body.user).toEqual({ id: '7', rol: 'cajero' });
  expect(login).toHaveBeenCalledWith(expect.anything(), { ip: '127.0.0.1' });
  expect(typeof flow.rotation.rotate).toBe('function');
});

test('revoca la sesión si el resultado transaccional no permite emitir', async () => {
  const { flow, sessions } = setup(jest.fn().mockResolvedValue({ status: 200,
    body: { sessionId: sid, userId: '7', role: 'desconocido', renewal: 'a'.repeat(43), expiresAt: expiry } }));
  expect((await flow.login({}, {})).status).toBe(503);
  expect(sessions.revokeSession).toHaveBeenCalledWith(sid);
});

test('emite JWT para resultado transaccional de repartidor', async () => {
  const { flow, tokens } = setup(jest.fn().mockResolvedValue({ status: 200,
    body: { sessionId: sid, userId: '7', role: 'repartidor', renewal: 'a'.repeat(43), expiresAt: expiry } }));
  const result = await flow.login({}, {});
  expect(result.status).toBe(200);
  expect(result.body.user.rol).toBe('repartidor');
  expect(tokens.verifyForSession(result.body.token, expiry).sid).toBe(sid);
});

test('sin dependencias confiables falla cerrado', () => {
  expect(() => createTransactionalRuntime({})).toThrow();
});
