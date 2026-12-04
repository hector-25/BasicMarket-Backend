'use strict';

const { passwordPolicy } = require('../autenticacion/services/password-policy');

test.each([
  ['Abcdefghi12', false],
  ['Abcdefghij12', true],
  ['A1' + 'a'.repeat(70), true],
  ['A1' + 'a'.repeat(71), false],
  ['A1' + 'é'.repeat(35), true],
  ['A1' + 'é'.repeat(36), false],
  ['A1' + '😀'.repeat(9), false],
  ['A1' + '😀'.repeat(10), true],
])('política de contraseña para %s', (value, valid) => {
  expect(passwordPolicy(value)).toBe(valid);
});
