'use strict';

const { createMysqlPhysicalDriver, createMysqlTransactionManager } = require('../autenticacion/repositories/mysql-physical-driver');

const env = { NODE_ENV: 'development', DB_HOST: '127.0.0.1', DB_PORT: '3307',
  DB_NAME: 'basicmarket_autenticacion_mvp', DB_USER: 'bm_auth_app', DB_PASSWORD: 'sintetica', DB_TLS: 'false' };

function connection(state = {}) {
  return {
    execute: jest.fn(async sql => {
      if (sql.startsWith('SELECT @@session')) return [[{ zona: state.zona || '+00:00',
        aislamiento: state.aislamiento || 'READ-COMMITTED', autocommit: 1 }]];
      return [{ affectedRows: 0 }];
    }),
    beginTransaction: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(), destroy: jest.fn()
  };
}

test('construcción diferida y sesión UTC con aislamiento explícito', async () => {
  const conn = connection();
  const connect = jest.fn().mockResolvedValue(conn);
  const manager = createMysqlTransactionManager({ env, connect });
  expect(connect).not.toHaveBeenCalled();
  expect(await manager.run(async tx => { await tx.execute('SELECT 1', []); return 7; })).toBe(7);
  expect(connect).toHaveBeenCalledWith(expect.objectContaining({ timezone: 'Z', bigNumberStrings: true }));
  expect(conn.execute.mock.calls.map(call => call[0])).toEqual([
    "SET SESSION time_zone = '+00:00'", 'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED',
    'SET SESSION autocommit = 1',
    'SELECT @@session.time_zone AS zona, @@session.transaction_isolation AS aislamiento, @@session.autocommit AS autocommit',
    'SELECT 1'
  ]);
  expect(conn.commit).toHaveBeenCalledTimes(1);
  expect(conn.destroy).toHaveBeenCalledTimes(1);
});

test('destruye conexión y deniega si la sesión no cumple UTC', async () => {
  const conn = connection({ zona: 'SYSTEM' });
  const manager = createMysqlTransactionManager({ env, connect: jest.fn().mockResolvedValue(conn) });
  await expect(manager.run(async () => true)).rejects.toThrow();
  expect(conn.beginTransaction).not.toHaveBeenCalled();
  expect(conn.destroy).toHaveBeenCalledTimes(1);
});

test('no filtra detalles de conexión y rechaza configuración insegura', async () => {
  const driver = createMysqlPhysicalDriver({ env, connect: jest.fn().mockRejectedValue(new Error('datos privados')) });
  await expect(driver.open()).rejects.toThrow('Proveedor no disponible');
  expect(() => createMysqlPhysicalDriver({ env: { ...env, DB_USER: 'root' } })).toThrow();
});
