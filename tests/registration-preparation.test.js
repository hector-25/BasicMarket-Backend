'use strict';

const bcrypt = require('bcrypt');
const { validateRegistration, createRegistrationPreparation } = require('../autenticacion/services/registration-preparation');

const input = { nombre: 'Ana', apellido: 'Prueba', correo: '  ANA@example.test ', telefono: '123456789', contrasena: 'frase de prueba larga' };

test('normaliza correo y rechaza campos adicionales, incluso rol', () => {
  expect(validateRegistration(input).correo).toBe('ana@example.test');
  expect(validateRegistration({ ...input, rol: 'administrador' })).toBeNull();
  expect(validateRegistration({ ...input, contrasena: 'corta' })).toBeNull();
  expect(validateRegistration({ ...input, contrasena: 'á'.repeat(37) })).toBeNull();
  expect(validateRegistration({ ...input, correo: 'incorrecto' })).toBeNull();
});

test('puerto simulado recibe bcrypt sin contraseña ni rol y permanece cerrado', async () => {
  const transaction = jest.fn(async () => {});
  const register = createRegistrationPreparation({ hashPassword: (value) => bcrypt.hash(value, 4), registerTransaction: transaction });
  expect((await register(input)).status).toBe(503);
  const arg = transaction.mock.calls[0][0];
  expect(arg).not.toHaveProperty('contrasena');
  expect(arg).not.toHaveProperty('rol');
  expect(await bcrypt.compare(input.contrasena, arg.hash)).toBe(true);
});

test('entrada inválida no invoca puertos y error o commit incierto no se filtran', async () => {
  const transaction = jest.fn(async () => { throw new Error('COMMIT_UNKNOWN'); });
  const register = createRegistrationPreparation({ hashPassword: (value) => bcrypt.hash(value, 4), registerTransaction: transaction });
  expect((await register({ ...input, nombre: '' })).status).toBe(400);
  expect(transaction).not.toHaveBeenCalled();
  expect(await register(input)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
});
