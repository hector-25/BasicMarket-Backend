'use strict';

const { createServiceAuth } = require('../interno/servicio');

const key = 'k'.repeat(48);

test('firma y verifica con vigencia corta y rechaza repetición', () => {
  let now = 1_700_000_000_000;
  const auth = createServiceAuth({ key, now: () => now });
  const token = auth.token();
  expect(auth.valid(token)).toBe(true);
  expect(auth.valid(token)).toBe(false); // nonce ya consumido
  expect(auth.valid(token, { replay: false })).toBe(true);
  now += 61_000;
  expect(auth.valid(auth.token())).toBe(true);
});

test('rechaza firma manipulada, servicio distinto y antigüedad excesiva', () => {
  let now = 1_700_000_000_000;
  const auth = createServiceAuth({ key, now: () => now });
  const token = auth.token();
  expect(auth.valid(`${token.slice(0, -1)}${token.endsWith('0') ? '1' : '0'}`)).toBe(false);
  const other = createServiceAuth({ key, service: 'otro', now: () => now }).token();
  expect(auth.valid(other)).toBe(false);
  now += 120_000;
  expect(auth.valid(token)).toBe(false);
  expect(auth.valid('no-es-un-token')).toBe(false);
  expect(auth.valid(undefined)).toBe(false);
});

test('sin clave suficiente no se construye y no hay valor por defecto', () => {
  expect(() => createServiceAuth({ key: 'corta' })).toThrow();
  expect(() => createServiceAuth({ key })).not.toThrow();
});
