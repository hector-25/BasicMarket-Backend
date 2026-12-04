'use strict';

const { createExclusivePhysicalProvider } = require('../autenticacion/repositories/exclusive-physical-provider');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

function fixture() {
  const connection = { destroy: jest.fn(), beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(), rollback: jest.fn().mockResolvedValue(), execute: jest.fn() };
  const driver = { open: jest.fn().mockResolvedValue(connection),
    configureUtcIsolation: jest.fn().mockResolvedValue(), verifyState: jest.fn().mockResolvedValue(true) };
  return { connection, driver, provider: createExclusivePhysicalProvider({ driver, timeoutMs: 30 }) };
}

test('configura, verifica y destruye tras commit sin liberar ni reconectar', async () => {
  const f = fixture();
  await expect(createTransactionManager({ provider: f.provider, timeoutMs: 1000 }).run(async () => 'ok')).resolves.toBe('ok');
  expect(f.driver.configureUtcIsolation).toHaveBeenCalledWith(f.connection);
  expect(f.driver.verifyState).toHaveBeenCalledWith(f.connection);
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.driver.open).toHaveBeenCalledTimes(1);
});

test.each(['configureUtcIsolation', 'verifyState'])('fallo de %s destruye', async (method) => {
  const f = fixture(); f.driver[method].mockRejectedValue(new Error('privado'));
  await expect(f.provider.acquire()).rejects.toThrow('Proveedor no disponible');
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
});

test('estado inseguro y objeto repetido fallan cerrados', async () => {
  const f = fixture(); f.driver.verifyState.mockResolvedValueOnce(false);
  await expect(f.provider.acquire()).rejects.toThrow();
  await expect(f.provider.acquire()).rejects.toThrow();
  expect(f.driver.open).toHaveBeenCalledTimes(2);
});

test('dos proveedores no prestan simultáneamente el mismo objeto de conexión', async () => {
  const f = fixture();
  const other = createExclusivePhysicalProvider({ driver: f.driver, timeoutMs: 30 });
  const lease = await f.provider.acquire();
  await expect(other.acquire()).rejects.toThrow('Proveedor no disponible');
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  lease.destroy();
});

test('conexión tardía es destruida sin configurar', async () => {
  const f = fixture(); let resolve;
  f.driver.open.mockReturnValue(new Promise((r) => { resolve = r; }));
  await expect(f.provider.acquire()).rejects.toThrow();
  resolve(f.connection); await new Promise((r) => setImmediate(r));
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.driver.configureUtcIsolation).not.toHaveBeenCalled();
});

test('commit incierto destruye sin reintento', async () => {
  const f = fixture(); f.connection.commit.mockRejectedValue(new Error('privado'));
  await expect(createTransactionManager({ provider: f.provider, timeoutMs: 1000 }).run(async () => {})).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  expect(f.connection.destroy).toHaveBeenCalledTimes(1);
  expect(f.driver.open).toHaveBeenCalledTimes(1);
});
