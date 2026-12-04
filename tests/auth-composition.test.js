'use strict';

const { createAuthComposition } = require('../autenticacion/services/auth-composition');
const { createTransactionalLogin } = require('../autenticacion/services/transactional-login');
const { createTransactionalRotation } = require('../autenticacion/repositories/rotation-transactional');
const { createSessionManager } = require('../autenticacion/services/session-manager');
const { createLogin } = require('../autenticacion/services/login');
const { createAccessToken, createSessionAccessToken } = require('../autenticacion/services/access-token');

const tokenConfig = { key: Buffer.alloc(32, 7), issuer: 'ensayo', audience: 'ensayo' };

function prototypes() {
  const manager = { run: jest.fn() };
  const now = () => new Date();
  const randomBytes = jest.fn();
  const login = createTransactionalLogin({ manager, now, randomBytes,
    attempts: { reserve() {}, confirm() {} }, verifiedSession: { create() {} },
    passwordVerifier: { verify() {} } });
  const rotation = createTransactionalRotation({ manager, now, randomBytes });
  return { login, rotation, manager, tokens: createSessionAccessToken(tokenConfig) };
}

test('solo acepta instancias de ambas fábricas y permanece cerrado', async () => {
  const f = prototypes(); const c = createAuthComposition({ login: f.login, rotation: f.rotation, tokens: f.tokens });
  await expect(c.login()).resolves.toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  await expect(c.renew()).resolves.toEqual({ ok: false });
  expect(f.manager.run).not.toHaveBeenCalled();
  expect(Object.isFrozen(c)).toBe(true);
});

test('rechaza gestor y login legacy, duplicados y marcas aparentes', () => {
  const f = prototypes();
  const sessions = Object.fromEntries(['createSession', 'findActiveSession', 'revokeSession', 'issueRenewal', 'consumeRenewal'].map((k) => [k, () => {}]));
  const legacy = createSessionManager({ sessions, tokens: { sign() {}, verify() {} } });
  const oldLogin = createLogin({ repository: {}, passwordVerifier: {}, sessionIssuer: legacy });
  for (const pair of [
    { login: oldLogin, rotation: f.rotation, tokens: f.tokens }, { login: f.login, rotation: legacy, tokens: f.tokens },
    { login: f.login, rotation: { ...f.rotation }, tokens: f.tokens },
    { login: (...args) => f.login(...args), rotation: f.rotation, tokens: f.tokens },
    { login: f.login, rotation: f.rotation, tokens: f.tokens, sessions: legacy }, { login: f.login }, {}, null
  ]) expect(() => createAuthComposition(pair)).toThrow('Composición no disponible');
});

test('exige fachada de fábrica, no adaptador mixto, legacy ni imitaciones', () => {
  const f = prototypes();
  const mixed = createAccessToken(tokenConfig);
  const legacy = { sign: mixed.sign, verify: mixed.verify };
  const imitation = Object.freeze({ signForSession: mixed.signForSession, verifyForSession: mixed.verifyForSession });
  for (const tokens of [undefined, null, legacy, mixed, imitation, { ...f.tokens },
    { signForSession() {}, verifyForSession() {} }, { signForSession() {} }]) {
    expect(() => createAuthComposition({ login: f.login, rotation: f.rotation, tokens }))
      .toThrow('Composición no disponible');
  }
  expect(f.manager.run).not.toHaveBeenCalled();
});

test('no permite sustituir las funciones de las instancias verificadas', () => {
  const f = prototypes();
  expect(Object.isFrozen(f.login)).toBe(true);
  expect(Object.isFrozen(f.rotation)).toBe(true);
  expect(() => { f.rotation.rotate = () => ({ ok: true }); }).toThrow(TypeError);
});
