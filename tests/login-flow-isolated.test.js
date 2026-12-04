'use strict';

const request = require('supertest');
const { createTransactionalLogin, FIND } = require('../autenticacion/services/transactional-login');
const { createSessionAccessToken } = require('../autenticacion/services/access-token');
const { createIsolatedLoginFlow } = require('../autenticacion/services/login-flow-isolated');
const { createLoginTestHarness } = require('../autenticacion/http/login-test-harness');
const { createGatewayLoginTestHarness } = require('../gateway/login-test-harness');
const { SQL: P } = require('../autenticacion/repositories/postcommit-validity');

const base = Date.parse('2026-01-01T00:00:00Z');
const input = { correo: 'persona@example.test', contrasena: 'sintetica' };

function setup() {
  const state = { fail: false, matched: true, role: 'administrador', session: null, renewal: null };
  const user = { id: '7', correo_normalizado: input.correo, habilitado: 1,
    correo_verificado_en: new Date(base - 1000), hash_bcrypt: 'valor simulado', cambiado_en: new Date(base - 1000) };
  const tx = { execute: async (sql) => {
    if (state.fail) throw new Error('detalles privados');
    if (sql === FIND) return [[{ ...user, rol: state.role }]];
    if (sql === P.utcNow) return [[{ ahora_utc: new Date(base) }]];
    if (sql === P.validity) return [[{ sesion_vigente: 1, renovacion_vigente: 1 }]];
    if (sql === P.rows) {
      const s = state.session, r = state.renewal;
      return [[{ sesion_id: s.id, usuario_id: user.id, creada_en: new Date(base), sesion_expira: s.end,
        sesion_revocada: null, renovacion_id: r.id, renovacion_sesion: s.id, secreto_hash: r.hash,
        emitida_en: new Date(base), renovacion_expira: s.end, utilizada_en: null, renovacion_revocada: null }]];
    }
    throw new Error('consulta inesperada');
  } };
  const manager = { run: async (fn) => fn(tx) };
  const attempts = { reserve: async () => ({ allowed: true, expiresAt: new Date(base + 30000) }),
    confirm: async () => ({ confirmed: true }) };
  const verifiedSession = { create: async (_, data) => {
    state.session = { id: data.sessionId, end: data.expiresAt };
    state.renewal = { id: data.renewalId, hash: data.renewalHash };
    return { prepared: true };
  } };
  let sequence = 0;
  const login = createTransactionalLogin({ manager, attempts, verifiedSession,
    passwordVerifier: { verify: async () => state.matched }, randomBytes: (n) => Buffer.alloc(n, ++sequence) });
  const tokens = createSessionAccessToken({ key: Buffer.alloc(32, 4), issuer: 'ensayo', audience: 'ensayo', now: () => base });
  const revoke = jest.fn(async () => {});
  const flow = createIsolatedLoginFlow({ login, tokens, revoke, now: () => base });
  const auth = createLoginTestHarness({ login: flow, trustedContext: () => ({ ip: '192.0.2.1' }) });
  const transport = jest.fn(async (body) => {
    const response = await request(auth).post('/api/auth/login').send(body);
    return { status: response.status, body: response.body };
  });
  const gateway = createGatewayLoginTestHarness({ transport });
  return { state, tokens, revoke, flow, auth, gateway, transport };
}

test('gateway y auth simulados ejecutan login transaccional y firman JWT ligado a sesión', async () => {
  const f = setup();
  const response = await request(f.gateway).post('/api/auth/login').send(input);
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.role).toBe('administrador');
  const claims = f.tokens.verifyForSession(response.body.access, f.state.session.end);
  expect(claims.sub).toBe('7');
  expect(claims.sid).toBe(f.state.session.id.toString('hex'));
  expect(response.body.renewal).toMatch(/^[A-Za-z0-9_-]{43}$/);
});

test('entrada inválida, credenciales y rol insuficiente no emiten credenciales', async () => {
  const f = setup();
  expect((await request(f.gateway).post('/api/auth/login').send({ correo: 'invalido' })).status).toBe(400);
  expect(f.transport).not.toHaveBeenCalled();
  f.state.matched = false;
  expect((await request(f.gateway).post('/api/auth/login').send(input)).status).toBe(401);
  f.state.matched = true; f.state.role = 'desconocido';
  expect((await request(f.gateway).post('/api/auth/login').send(input)).status).toBe(401);
});

test('fallo de dependencia y transporte fallan cerrados', async () => {
  const f = setup(); f.state.fail = true;
  expect((await request(f.gateway).post('/api/auth/login').send(input)).status).toBe(503);
  const gateway = createGatewayLoginTestHarness({ transport: async () => { throw new Error('privado'); } });
  const result = await request(gateway).post('/api/auth/login').send(input);
  expect(result.status).toBe(503);
  expect(result.body).toEqual({ error: 'Servicio no disponible' });
});

test('los arneses no se crean ni funcionan fuera de test', async () => {
  const f = setup(); const previous = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    expect(() => createGatewayLoginTestHarness({ transport: () => {} })).toThrow();
    expect(() => createLoginTestHarness({ login: () => {}, trustedContext: () => {} })).toThrow();
    expect((await request(f.gateway).post('/api/auth/login').send(input)).status).toBe(503);
  } finally { process.env.NODE_ENV = previous; }
});
