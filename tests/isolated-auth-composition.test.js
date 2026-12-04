'use strict';

jest.mock('../autenticacion/repositories/transaction-manager', () => {
  const actual = jest.requireActual('../autenticacion/repositories/transaction-manager');
  return { ...actual, createTransactionManager: jest.fn(actual.createTransactionManager) };
});
jest.mock('../autenticacion/services/transactional-login', () => {
  const actual = jest.requireActual('../autenticacion/services/transactional-login');
  return { ...actual, createTransactionalLogin: jest.fn(actual.createTransactionalLogin) };
});
jest.mock('../autenticacion/repositories/rotation-transactional', () => {
  const actual = jest.requireActual('../autenticacion/repositories/rotation-transactional');
  return { ...actual, createTransactionalRotation: jest.fn(actual.createTransactionalRotation) };
});

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { createIsolatedAuthComposition } = require('../autenticacion/services/isolated-auth-composition');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');
const { createTransactionalLogin } = require('../autenticacion/services/transactional-login');
const { createTransactionalRotation } = require('../autenticacion/repositories/rotation-transactional');
const { SQL } = require('../autenticacion/repositories/attempts-transactional');
const { createAccessToken, createSessionAccessToken } = require('../autenticacion/services/access-token');

let dummyHash;
beforeAll(async () => { dummyHash = await bcrypt.hash('valor sintético de prueba', 4); });
beforeEach(() => jest.clearAllMocks());

function fixture() {
  const connection = { beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(),
    destroy: jest.fn(), execute: jest.fn(async () => [[{ ahora_utc: new Date('2026-01-01T00:00:00Z') }]]) };
  const driver = { open: jest.fn(async () => connection), configureUtcIsolation: jest.fn(),
    verifyState: jest.fn(async () => true) };
  return { connection, driver, options: { driver, timeoutMs: 1000,
    versions: [{ version: 1, key: Buffer.alloc(32, 7) }], requiredVersions: [1], writeVersion: 1,
    canonicalizeIp: (ip) => ip, dummyHash, now: () => new Date('2026-01-01T00:00:00Z'),
    randomBytes: (n) => Buffer.alloc(n, 8), tokens: createSessionAccessToken({
      key: Buffer.alloc(32, 7), issuer: 'ensayo', audience: 'ensayo' }) } };
}

test('ensambla provider y gestor compartido, expone solo barrera que no invoca driver', async () => {
  const f = fixture();
  const sign = jest.spyOn(jwt, 'sign');
  const verify = jest.spyOn(jwt, 'verify');
  try {
  const composition = createIsolatedAuthComposition(f.options);
  const manager = createTransactionManager.mock.results[0].value;
  expect(createTransactionalLogin.mock.calls[0][0].manager).toBe(manager);
  expect(createTransactionalRotation.mock.calls[0][0].manager).toBe(manager);
  expect(Reflect.ownKeys(composition)).toEqual(['login', 'renew']);
  expect(await composition.login({ correo: 'persona@example.test', contrasena: 'sintética' })).toEqual({
    status: 503, body: { error: 'Servicio no disponible' }
  });
  expect(await composition.renew('entrada sintética')).toEqual({ ok: false });
  expect(f.driver.open).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
  expect(verify).not.toHaveBeenCalled();
  expect(Object.isFrozen(composition)).toBe(true);
  } finally {
    sign.mockRestore();
    verify.mockRestore();
  }
});

test('gestor ensamblado usa driver falso, configura, confirma y destruye conexión', async () => {
  const f = fixture();
  createIsolatedAuthComposition(f.options);
  // El gestor se inspecciona mediante la espía de prueba, nunca por la API cerrada.
  const manager = createTransactionManager.mock.results[0].value;
  const rows = await manager.run(async (tx) => (await tx.execute(SQL.utcNow, []))[0]);
  expect(rows[0].ahora_utc).toEqual(new Date('2026-01-01T00:00:00Z'));
  expect(f.driver.configureUtcIsolation).toHaveBeenCalledWith(f.connection);
  expect(f.driver.verifyState).toHaveBeenCalledWith(f.connection);
  expect(f.connection.beginTransaction).toHaveBeenCalledTimes(1);
  expect(f.connection.commit).toHaveBeenCalledTimes(1);
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
});

test('commit incierto destruye y no reintenta ni devuelve resultado del callback', async () => {
  const f = fixture(); f.connection.commit.mockRejectedValue(new Error('detalle privado'));
  createIsolatedAuthComposition(f.options);
  const manager = createTransactionManager.mock.results[0].value;
  const work = jest.fn(async () => ({ dato: 'sintético' }));
  await expect(manager.run(work)).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  expect(work).toHaveBeenCalledTimes(1);
  expect(f.connection.commit).toHaveBeenCalledTimes(1);
  expect(f.connection.rollback).not.toHaveBeenCalled();
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
});

test('configuración inválida no abre proveedor ni expone detalles', () => {
  const f = fixture();
  expect(() => createIsolatedAuthComposition({ ...f.options, dummyHash: 'inválido' }))
    .toThrow(/^Composición no disponible$/);
  expect(f.driver.open).not.toHaveBeenCalled();
});

test('rechaza tokens ausentes, legacy, mixtos y fachada imitada antes de ensamblar', () => {
  const f = fixture();
  const mixed = createAccessToken({ key: Buffer.alloc(32, 7), issuer: 'ensayo', audience: 'ensayo' });
  for (const tokens of [undefined, null, { sign() {}, verify() {} }, mixed,
    { ...f.options.tokens }, { signForSession() {}, verifyForSession() {} }]) {
    expect(() => createIsolatedAuthComposition({ ...f.options, tokens })).toThrow(/^Composición no disponible$/);
  }
  expect(createTransactionManager).not.toHaveBeenCalled();
  expect(createTransactionalLogin).not.toHaveBeenCalled();
  expect(createTransactionalRotation).not.toHaveBeenCalled();
  expect(f.driver.open).not.toHaveBeenCalled();
});

test('reloj no fiable no permite emitir ni ejecutar servicios', async () => {
  const f = fixture();
  const now = jest.fn(() => { throw new Error('reloj no fiable'); });
  const c = createIsolatedAuthComposition({ ...f.options, now });
  expect(await c.login({ correo: 'persona@example.test', contrasena: 'sintética' })).toEqual({
    status: 503, body: { error: 'Servicio no disponible' }
  });
  expect(await c.renew('entrada sintética')).toEqual({ ok: false });
  expect(now).not.toHaveBeenCalled();
  expect(f.driver.open).not.toHaveBeenCalled();
});
