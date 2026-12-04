'use strict';

jest.mock('../autenticacion/repositories/mysql-physical-driver', () => ({
  createMysqlTransactionManager: jest.fn(() => ({ run: jest.fn() }))
}));
jest.mock('../autenticacion/runtime', () => ({ createAuthRuntime: jest.fn(() => ({ enabled: true })) }));

const { createMysqlTransactionManager } = require('../autenticacion/repositories/mysql-physical-driver');
const { createAuthRuntime } = require('../autenticacion/runtime');
const { createMysqlAuthRuntime } = require('../autenticacion/mysql-runtime');

beforeEach(() => jest.clearAllMocks());

test('sin habilitación no crea gestor ni runtime', () => {
  expect(createMysqlAuthRuntime({ AUTH_RF01_ENABLED: 'false' })).toBeNull();
  expect(createMysqlTransactionManager).not.toHaveBeenCalled();
  expect(createAuthRuntime).not.toHaveBeenCalled();
});

test('exige frontera de IP antes de preparar el gestor', () => {
  expect(() => createMysqlAuthRuntime({ AUTH_RF01_ENABLED: 'true' })).toThrow('IP confiable');
  expect(createMysqlTransactionManager).not.toHaveBeenCalled();
});

test('conecta proveedor y composición sin abrir conexión y valida canonicalización', () => {
  const env = { AUTH_RF01_ENABLED: 'true' };
  const connect = jest.fn();
  expect(createMysqlAuthRuntime(env, { connect, canonicalizeIp: ip => ip })).toEqual({ enabled: true });
  expect(createMysqlTransactionManager).toHaveBeenCalledWith({ env, connect });
  expect(connect).not.toHaveBeenCalled();
  const dependencies = createAuthRuntime.mock.calls[0][1];
  expect(dependencies.transactionManager.run).toBeDefined();
  expect(dependencies.canonicalizeIp('127.0.0.1')).toBe('127.0.0.1');
  expect(() => dependencies.canonicalizeIp('cabecera-manipulada')).toThrow();
});
