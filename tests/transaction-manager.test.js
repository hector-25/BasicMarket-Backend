'use strict';

const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

function setup(overrides = {}) {
  const connection = { beginTransaction: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(), execute: jest.fn().mockResolvedValue([[]]), ...overrides };
  const lease = { connection, cleanExclusiveUtc: true, release: jest.fn(), destroy: jest.fn() };
  const provider = { acquire: jest.fn().mockResolvedValue(lease) };
  return { connection, lease, provider, manager: createTransactionManager({ provider, timeoutMs: 20 }) };
}

test('confirma antes de liberar y entrega únicamente puerto execute', async () => {
  const { manager, connection, lease } = setup();
  await expect(manager.run(async (tx) => {
    expect(tx.commit).toBeUndefined();
    await tx.execute('SELECT ?', [1]);
    return 'ok';
  })).resolves.toBe('ok');
  expect(connection.commit).toHaveBeenCalledTimes(1);
  expect(lease.release).toHaveBeenCalledTimes(1);
  expect(connection.commit.mock.invocationCallOrder[0]).toBeLessThan(lease.release.mock.invocationCallOrder[0]);
});

test('rechaza proveedor sin declaración de sesión segura', async () => {
  const { manager, lease, connection } = setup();
  lease.cleanExclusiveUtc = false;
  await expect(manager.run(async () => {})).rejects.toMatchObject({ code: 'PROVIDER' });
  expect(lease.destroy).toHaveBeenCalled();
  expect(connection.beginTransaction).not.toHaveBeenCalled();
});

test('fallo de begin destruye sin rollback', async () => {
  const { manager, connection, lease } = setup({ beginTransaction: jest.fn().mockRejectedValue(new Error()) });
  await expect(manager.run(async () => {})).rejects.toMatchObject({ code: 'BEGIN' });
  expect(lease.destroy).toHaveBeenCalled();
  expect(connection.rollback).not.toHaveBeenCalled();
});

test('error de trabajo hace rollback y libera', async () => {
  const { manager, connection, lease } = setup();
  await expect(manager.run(async () => { throw new Error(); })).rejects.toMatchObject({ code: 'WORK' });
  expect(connection.rollback).toHaveBeenCalled();
  expect(lease.release).toHaveBeenCalled();
  expect(connection.commit).not.toHaveBeenCalled();
});

test('rollback fallido destruye', async () => {
  const { manager, lease } = setup({ rollback: jest.fn().mockRejectedValue(new Error()) });
  await expect(manager.run(async () => { throw new Error(); })).rejects.toMatchObject({ code: 'WORK' });
  expect(lease.destroy).toHaveBeenCalled();
  expect(lease.release).not.toHaveBeenCalled();
});

test.each(['rechazo', 'timeout'])('commit incierto (%s) destruye sin rollback', async (kind) => {
  let resolveCommit;
  const commit = kind === 'rechazo' ? jest.fn().mockRejectedValue(new Error()) :
    jest.fn(() => new Promise((resolve) => { resolveCommit = resolve; }));
  const { manager, connection, lease } = setup({ commit });
  await expect(manager.run(async () => 'secreto')).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  if (resolveCommit) resolveCommit();
  await Promise.resolve();
  expect(lease.destroy).toHaveBeenCalledTimes(1);
  expect(connection.rollback).not.toHaveBeenCalled();
  expect(lease.release).not.toHaveBeenCalled();
});

test('timeout de trabajo destruye y cierra puerto tardío', async () => {
  const { manager, lease, connection } = setup();
  let tx;
  await expect(manager.run(async (port) => { tx = port; await new Promise(() => {}); }))
    .rejects.toMatchObject({ code: 'WORK_UNCERTAIN' });
  expect(() => tx.execute('SELECT 1', [])).toThrow();
  expect(lease.destroy).toHaveBeenCalled();
  expect(connection.rollback).not.toHaveBeenCalled();
});

test('consulta pendiente al terminar impide commit y destruye', async () => {
  const { manager, lease, connection } = setup({ execute: jest.fn(() => new Promise(() => {})) });
  await expect(manager.run(async (tx) => { tx.execute('SELECT ?', [1]); }))
    .rejects.toMatchObject({ code: 'WORK_PENDING' });
  expect(connection.commit).not.toHaveBeenCalled();
  expect(lease.destroy).toHaveBeenCalled();
});

test('adquisición tardía destruye sin utilizar', async () => {
  const { lease, connection } = setup();
  let resolve;
  const manager = createTransactionManager({ provider: { acquire: () => new Promise((r) => { resolve = r; }) }, timeoutMs: 10 });
  await expect(manager.run(async () => {})).rejects.toMatchObject({ code: 'ACQUIRE' });
  resolve(lease);
  await new Promise((done) => setImmediate(done));
  expect(lease.destroy).toHaveBeenCalled();
  expect(connection.beginTransaction).not.toHaveBeenCalled();
});

test('fallo de release posterior a commit no cambia resultado', async () => {
  const { manager, lease } = setup();
  lease.release.mockImplementation(() => { throw new Error(); });
  await expect(manager.run(async () => 'ok')).resolves.toBe('ok');
  expect(lease.destroy).toHaveBeenCalled();
});
