'use strict';

const { readPort } = require('../config/port');

test('usa el valor por defecto o el puerto configurado', () => {
  expect(readPort({}, 'GATEWAY_PORT', 4000)).toBe(4000);
  expect(readPort({}, 'AUTH_PORT', 4001)).toBe(4001);
  expect(readPort({ PORT: '65535' }, 'PORT', 4000)).toBe(65535);
  expect(readPort({ PORT: '1' }, 'PORT', 4000)).toBe(1);
});

test.each(['', '0', '65536', '-1', '1.5', ' 3000', 'abc', '1e3'])('rechaza puerto inválido %s', (value) => {
  expect(() => readPort({ PORT: value }, 'PORT', 4000)).toThrow('PORT debe ser un puerto entero');
});
