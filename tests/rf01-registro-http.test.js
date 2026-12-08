'use strict';

const request = require('supertest');
const { createAuthRuntime } = require('../autenticacion/runtime');
const { createApp } = require('../autenticacion/app');
const { createApp: createGateway } = require('../gateway/app');
const { createGatewayProxy } = require('../gateway/auth-proxy');
const { SQL } = require('../autenticacion/repositories/registration-limit');

const body = { nombre: 'Ana', apellido: 'Prueba', correo: 'ana@example.test', telefono: '0991234567', contrasena: 'ClavePrueba123' };
const env = { NODE_ENV: 'development', AUTH_RF01_ENABLED: 'true', AUTH_LOCAL_LOOPBACK_ONLY: 'true',
  AUTH_REGISTRO_CLIENTE_CANDIDATO: 'true', AUTH_JWT_KEY: Buffer.alloc(32, 8).toString('base64url'),
  AUTH_ATTEMPTS_KEY: Buffer.alloc(32, 9).toString('base64url'), AUTH_JWT_ISSUER: 'test', AUTH_JWT_AUDIENCE: 'test',
  DB_REGISTRATION_USER: 'bm_auth_registro', DB_REGISTRATION_PASSWORD: 'ficticia', AUTH_ORIGIN: 'http://127.0.0.1:4001' };

function fixture(overrides = {}) {
  let count = 0, duplicate = false, broken = false;
  const tx = { execute: jest.fn(async (sql) => {
    if (broken) throw new Error('offline');
    if (sql === SQL.lock) return [[{ ambito: 'ip' }]];
    if (sql === SQL.clock) return [[{ ahora_utc: new Date() }]];
    if (sql === SQL.count) return [Array.from({ length: count }, () => ({}))];
    if (sql === SQL.insert) { count++; return [{ affectedRows: 1 }]; }
    return [{ affectedRows: 1 }];
  }) };
  const conn = { beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {}, destroy: () => {},
    execute: jest.fn(async (sql) => {
      if (sql.includes('SELECT id FROM roles')) return [[{ id: 1 }]];
      if (sql.includes('INSERT INTO usuarios')) { if (duplicate) throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' }); return [{ insertId: 7 }]; }
      return [{ affectedRows: 1 }];
    }) };
  const pool = { getConnection: async () => conn, end: async () => {} };
  const runtime = createAuthRuntime({ ...env, ...overrides }, { createPool: () => pool, createRegistrationPool: () => pool,
    transactionManager: { run: async (fn) => fn(tx) }, canonicalizeIp: (ip) => ip,
    passwordVerifier: { verify: async () => true } });
  const auth = createApp(undefined, runtime);
  const proxy = createGatewayProxy({ env, fetchImpl: async (_url, init) => {
    const result = await request(auth).post('/api/auth/register').set('Content-Type', 'application/json').send(JSON.parse(init.body));
    return { status: result.status, headers: { get: () => 'application/json', getSetCookie: () => [] }, text: async () => JSON.stringify(result.body) };
  } });
  return { runtime, auth, gateway: createGateway(undefined, proxy), tx, conn,
    duplicate: () => { duplicate = true; }, fail: () => { broken = true; }, count: () => count };
}

test('Gateway reenvía alta candidata; duplicado tiene igual respuesta y cuenta intentos', async () => {
  const f = fixture();
  const first = await request(f.gateway).post('/api/auth/register').set('X-Forwarded-For', '192.0.2.1').send(body);
  f.duplicate();
  const second = await request(f.gateway).post('/api/auth/register').set('X-Forwarded-For', '192.0.2.2').send(body);
  expect(first.status).toBe(201);
  expect(second.body).toEqual(first.body);
  expect(f.count()).toBe(2);
  expect(f.conn.execute.mock.calls.some(([sql]) => sql.includes('verificaciones_email'))).toBe(false);
  await f.runtime.close();
});

test('flag apagado cierra la ruta y entradas indebidas cuentan para límite', async () => {
  const closed = fixture({ AUTH_REGISTRO_CLIENTE_CANDIDATO: 'false' });
  expect((await request(closed.gateway).post('/api/auth/register').send(body)).status).toBe(503);
  const f = fixture();
  expect((await request(f.gateway).post('/api/auth/register').send({ ...body, rol: 'administrador' })).status).toBe(400);
  expect(f.count()).toBe(1);
  await closed.runtime.close(); await f.runtime.close();
});

test('limita globalmente incluso ante IPs falsificadas y falla cerrado ante base indisponible', async () => {
  const f = fixture();
  for (let i = 0; i < 30; i++) {
    expect((await request(f.gateway).post('/api/auth/register').set('X-Forwarded-For', `192.0.2.${i}`).send({})).status).toBe(400);
  }
  expect((await request(f.gateway).post('/api/auth/register').set('X-Forwarded-For', '203.0.113.1').send(body)).status).toBe(429);
  const broken = fixture(); broken.fail();
  expect((await request(broken.auth).post('/api/auth/register').send(body)).status).toBe(503);
  await f.runtime.close(); await broken.runtime.close();
});
