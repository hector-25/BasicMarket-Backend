'use strict';

jest.mock('mysql2/promise', () => ({ createPool: jest.fn() }), { virtual: true });
const request = require('supertest');
const { createDatabase, configuration } = require('../autenticacion/repositories/database');

const env = { NODE_ENV: 'development', DB_HOST: '127.0.0.1', DB_PORT: '3307', DB_NAME: 'example', DB_USER: 'app', DB_PASSWORD: 'fake', DB_TLS: 'false' };
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };

test('configuración válida y política de seguridad', () => {
  expect(configuration(env)).toMatchObject({ connectionLimit: 5, connectTimeout: 5000, waitForConnections: false });
  for (const change of [{ DB_USER: 'RoOt' }, { DB_PASSWORD: '' }, { DB_PORT: '0' }, { NODE_ENV: 'test' }, { DB_HOST: '127.0.0.2' }, { DB_TLS: '' }]) {
    expect(() => configuration({ ...env, ...change })).toThrow();
  }
});

test('TLS requiere CA y nombre DNS, con verificación de identidad', () => {
  const tlsEnv = { ...env, NODE_ENV: 'production', DB_TLS: 'true', DB_HOST: 'db.example', DB_TLS_CA: 'ca.pem' };
  expect(configuration(tlsEnv, () => Buffer.from('fake')).ssl).toMatchObject({ rejectUnauthorized: true, verifyIdentity: true });
  expect(() => configuration({ ...tlsEnv, DB_HOST: '127.0.0.1' }, () => Buffer.from('fake'))).toThrow();
  expect(() => configuration(tlsEnv, () => { throw new Error('private'); })).toThrow();
});

test('arranque sin configuración y health independiente de readiness', async () => {
  const app = require('../autenticacion/app');
  const original = app.locals.database.ready;
  app.locals.database.ready = createDatabase({ env: {} }).ready;
  try {
    expect((await request(app).get('/health').expect(200)).body.status).toBe('ok');
    expect((await request(app).get('/ready').expect(503)).body).toEqual({ status: 'unavailable' });
  } finally { app.locals.database.ready = original; }
});

test('readiness responde 200 o 503 sin filtrar errores', async () => {
  const app = require('../autenticacion/app');
  const original = app.locals.database.ready;
  try {
    app.locals.database.ready = jest.fn().mockResolvedValue();
    expect((await request(app).get('/ready').expect(200)).body).toEqual({ status: 'ok' });
    app.locals.database.ready = jest.fn().mockRejectedValue(new Error('detalle privado'));
    expect((await request(app).get('/ready').expect(503)).body).toEqual({ status: 'unavailable' });
  } finally { app.locals.database.ready = original; }
});

test('consulta preparada y cierre del pool sin conexión al arrancar', async () => {
  const conn = { execute: jest.fn().mockResolvedValue([]), release: jest.fn(), destroy: jest.fn() };
  const pool = { getConnection: jest.fn().mockResolvedValue(conn), end: jest.fn().mockResolvedValue() };
  const createPool = jest.fn(() => pool);
  const db = createDatabase({ env, createPool });
  expect(createPool).not.toHaveBeenCalled();
  await db.ready();
  expect(conn.execute).toHaveBeenCalledWith('SELECT 1', []);
  expect(conn.release).toHaveBeenCalledTimes(1);
  await db.close(); await db.close();
  expect(pool.end).toHaveBeenCalledTimes(1);
  await expect(db.ready()).rejects.toThrow('No disponible');
});

describe('plazo y limpieza', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  test('adquisición tardía se destruye sin ejecutar y rechazos tardíos se absorben', async () => {
    const wait = deferred();
    const db = createDatabase({ env, createPool: () => ({ getConnection: () => wait.promise, end: async () => {} }) });
    const result = db.ready().catch(e => e.message);
    await tick(); jest.advanceTimersByTime(5000);
    expect(await result).toBe('No disponible');
    const conn = { destroy: jest.fn(), execute: jest.fn() };
    wait.resolve(conn); await tick();
    expect(conn.destroy).toHaveBeenCalledTimes(1); expect(conn.execute).not.toHaveBeenCalled();
    await db.close();
  });
  test('consulta pendiente se destruye al vencer y nunca se libera', async () => {
    const wait = deferred();
    const conn = { execute: () => wait.promise, release: jest.fn(), destroy: jest.fn() };
    const db = createDatabase({ env, createPool: () => ({ getConnection: async () => conn, end: async () => {} }) });
    const result = db.ready().catch(e => e.message);
    await tick(); jest.advanceTimersByTime(5000);
    expect(await result).toBe('No disponible');
    expect(conn.destroy).toHaveBeenCalledTimes(1); expect(conn.release).not.toHaveBeenCalled();
    wait.reject(new Error('fake')); await tick(); await db.close();
  });
  test('cierre cancela pendientes y limita adquisiciones estancadas', async () => {
    const wait = deferred();
    const pool = { getConnection: jest.fn(() => wait.promise), end: jest.fn().mockResolvedValue() };
    const db = createDatabase({ env, createPool: () => pool });
    const calls = Array.from({ length: 5 }, () => db.ready().catch(e => e.message));
    await tick(); await expect(db.ready()).rejects.toThrow();
    await db.close(); expect(await Promise.all(calls)).toEqual(Array(5).fill('No disponible'));
    wait.reject(new Error('fake')); await tick();
  });
});
