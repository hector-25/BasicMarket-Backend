'use strict';

const { createRegistrationRepository, DuplicateEmailError } = require('../autenticacion/repositories/registration');
const { correoAdmisible } = require('../autenticacion/services/verification-policy');

const input = { nombre: 'Ana', apellido: 'Prueba', correo: 'ana@example.test', telefono: '0991234567',
  hash: '$2b$12$' + 'a'.repeat(53), correlationId: 'a'.repeat(32) };

function setup(failure) {
  const connection = {
    beginTransaction: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql) => {
      if (failure && sql.includes(failure.sql)) throw failure.error;
      if (sql.includes('SELECT id FROM roles')) return [[{ id: 3 }]];
      if (sql.includes('INSERT INTO usuarios')) return [{ insertId: 42 }];
      return [{ affectedRows: 1 }];
    })
  };
  return { connection, repository: createRegistrationRepository({ getConnection: async () => connection }) };
}

test('crea cliente activo no verificado con credencial y auditoría en una transacción', async () => {
  const { connection, repository } = setup();
  await expect(repository.createUnverifiedClient(input)).resolves.toEqual({ usuarioId: '42' });
  expect(connection.execute).toHaveBeenCalledTimes(4);
  expect(connection.execute.mock.calls[1][0]).toMatch(/NULL, TRUE/);
  expect(connection.commit).toHaveBeenCalledTimes(1);
  expect(connection.rollback).not.toHaveBeenCalled();
});

test('duplicado concurrente revierte sin crear credencial', async () => {
  const { connection, repository } = setup({ sql: 'INSERT INTO usuarios', error: { code: 'ER_DUP_ENTRY' } });
  await expect(repository.createUnverifiedClient(input)).rejects.toBeInstanceOf(DuplicateEmailError);
  expect(connection.rollback).toHaveBeenCalledTimes(1);
  expect(connection.commit).not.toHaveBeenCalled();
});

test('fallo de auditoría revierte toda el alta', async () => {
  const { connection, repository } = setup({ sql: 'INSERT INTO auditoria', error: new Error('fallo') });
  await expect(repository.createUnverifiedClient(input)).rejects.toThrow('Registro no disponible');
  expect(connection.rollback).toHaveBeenCalledTimes(1);
  expect(connection.commit).not.toHaveBeenCalled();
});

test('commit incierto no se presenta como rollback confirmado', async () => {
  const { connection, repository } = setup();
  connection.commit.mockRejectedValue(new Error('desconexión'));
  await expect(repository.createUnverifiedClient(input)).rejects.toThrow('Registro no disponible');
  expect(connection.rollback).not.toHaveBeenCalled();
  expect(connection.destroy).toHaveBeenCalled();
});

test('rechaza hash distinto a coste 12 y entradas no normalizadas', async () => {
  const { connection, repository } = setup();
  await expect(repository.createUnverifiedClient({ ...input, hash: input.hash.replace('$12$', '$10$') })).rejects.toThrow();
  await expect(repository.createUnverifiedClient({ ...input, correo: ' Ana@example.test' })).rejects.toThrow();
  expect(connection.beginTransaction).not.toHaveBeenCalled();
});

test('excepción candidata solo acepta NULL para cliente, nunca para personal ni fechas futuras', () => {
  const at = Date.now();
  expect(correoAdmisible('cliente', null, at, true)).toBe(true);
  expect(correoAdmisible('cliente', null, at)).toBe(false);
  for (const rol of ['administrador', 'cajero', 'repartidor']) expect(correoAdmisible(rol, null, at, true)).toBe(false);
  expect(correoAdmisible('cliente', undefined, at, true)).toBe(false);
  expect(correoAdmisible('cliente', new Date(at + 1), at, true)).toBe(false);
});
