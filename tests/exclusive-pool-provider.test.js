'use strict';

const { createExclusivePoolProvider } = require('../autenticacion/repositories/exclusive-pool-provider');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
function fixture(options = {}) {
  const connection = { beginTransaction: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(), execute: jest.fn().mockResolvedValue([[]]),
    release: jest.fn(), destroy: jest.fn(), ...options.connection };
  const pool = { getConnection: jest.fn().mockResolvedValue(connection) };
  const verifySession = options.verifySession || jest.fn().mockResolvedValue(true);
  const provider = createExclusivePoolProvider({ pool, verifySession, timeoutMs: options.timeoutMs || 30 });
  return { connection, pool, verifySession, provider };
}

test('no adquiere al crear y solo libera cuando el gestor confirma', async () => {
  const f = fixture();
  expect(f.pool.getConnection).not.toHaveBeenCalled();
  const manager = createTransactionManager({ provider: f.provider, timeoutMs: 1000 });
  await expect(manager.run(async (tx) => { await tx.execute('prueba', []); return 'ok'; })).resolves.toBe('ok');
  expect(f.verifySession).toHaveBeenCalledWith(f.connection);
  expect(f.connection.commit.mock.invocationCallOrder[0]).toBeLessThan(f.connection.release.mock.invocationCallOrder[0]);
  expect(f.connection.destroy).not.toHaveBeenCalled();
});

test.each(['falso', 'rechazo', 'síncrono'])('comprobador %s falla cerrado y destruye', async (kind) => {
  const verifySession = kind === 'falso' ? async () => false : kind === 'rechazo' ?
    async () => { throw new Error('detalle privado'); } : () => true;
  const f = fixture({ verifySession });
  await expect(f.provider.acquire()).rejects.toThrow(/^Proveedor no disponible$/);
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.connection.release).not.toHaveBeenCalled();
  expect(f.pool.getConnection).toHaveBeenCalledTimes(1);
});

test('timeout de adquisición destruye conexión tardía sin verificar ni liberar', async () => {
  const f = fixture({ timeoutMs: 10 }); const d = deferred();
  f.pool.getConnection.mockReturnValue(d.promise);
  await expect(f.provider.acquire()).rejects.toThrow('Proveedor no disponible');
  d.resolve(f.connection);
  await new Promise((resolve) => setImmediate(resolve));
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.verifySession).not.toHaveBeenCalled();
  expect(f.connection.release).not.toHaveBeenCalled();
});

test('timeout de comprobación destruye aunque el comprobador nunca termine', async () => {
  const d = deferred(); const f = fixture({ verifySession: () => d.promise, timeoutMs: 10 });
  await expect(f.provider.acquire()).rejects.toThrow('Proveedor no disponible');
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  d.resolve(true);
  await new Promise((resolve) => setImmediate(resolve));
  expect(f.connection.release).not.toHaveBeenCalled();
});

test('el timeout del gestor también destruye lease tardío del adaptador', async () => {
  const d = deferred(); const f = fixture({ verifySession: () => d.promise, timeoutMs: 1000 });
  const manager = createTransactionManager({ provider: f.provider, timeoutMs: 10 });
  await expect(manager.run(async () => {})).rejects.toMatchObject({ code: 'ACQUIRE' });
  d.resolve(true);
  await new Promise((resolve) => setImmediate(resolve));
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.connection.beginTransaction).not.toHaveBeenCalled();
});

test('pool que entrega dos veces la misma conexión invalida ambos préstamos', async () => {
  const f = fixture(); const lease = await f.provider.acquire();
  await expect(f.provider.acquire()).rejects.toThrow('Proveedor no disponible');
  expect(() => lease.release()).toThrow('Proveedor no disponible');
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.connection.release).not.toHaveBeenCalled();
});

test('fallo o promesa de release destruye y no intenta reconectar', async () => {
  const f = fixture({ connection: { release: jest.fn(() => Promise.resolve()) } });
  const lease = await f.provider.acquire();
  expect(() => lease.release()).toThrow('Proveedor no disponible');
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.pool.getConnection).toHaveBeenCalledTimes(1);
});

test('commit incierto destruye y nunca libera', async () => {
  const f = fixture({ connection: { commit: jest.fn().mockRejectedValue(new Error('privado')) } });
  const manager = createTransactionManager({ provider: f.provider, timeoutMs: 1000 });
  await expect(manager.run(async () => 'secreto')).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.connection.release).not.toHaveBeenCalled();
  expect(f.pool.getConnection).toHaveBeenCalledTimes(1);
});

test('configuración exige pool, comprobador y plazo', () => {
  expect(() => createExclusivePoolProvider()).toThrow('Proveedor no disponible');
  expect(() => createExclusivePoolProvider({ pool: { getConnection() {} }, timeoutMs: 10 })).toThrow();
});
