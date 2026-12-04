'use strict';

const bcrypt = require('bcrypt');
const { createDevelopmentCodes } = require('../autenticacion/services/development-codes');
let previous;
beforeEach(() => { previous = process.env.NODE_ENV; process.env.NODE_ENV = 'development'; });
afterEach(() => { process.env.NODE_ENV = previous; });

test('verificación simulada de un uso, genérica y sin exponer código', async () => {
  let instant = 1000000;
  const account = { verified: false, sessionVersion: 0 };
  const codes = createDevelopmentCodes({ accounts: new Map([['a@example.test', account]]), now: () => instant, randomInt: () => 12 });
  expect(await codes.request('verification', ' A@example.test ')).toEqual({ ok: true });
  expect(await codes.request('verification', 'missing@example.test')).toEqual({ ok: true });
  expect(await codes.confirm('verification', 'a@example.test', '000011')).toEqual({ ok: false });
  expect(await codes.confirm('verification', 'a@example.test', '000012')).toEqual({ ok: true });
  expect(account.verified).toBe(true);
  expect(await codes.confirm('verification', 'a@example.test', '000012')).toEqual({ ok: false });
});

test('reenvío invalida anterior, respeta límite y cinco fallos', async () => {
  let instant = 1000000, number = 1;
  const codes = createDevelopmentCodes({ accounts: new Map([['a@example.test', { verified: false }]]), now: () => instant, randomInt: () => number++ });
  await codes.request('verification', 'a@example.test');
  await codes.request('verification', 'a@example.test');
  instant += 60000;
  await codes.request('verification', 'a@example.test');
  for (let i = 0; i < 5; i++) expect((await codes.confirm('verification', 'a@example.test', '000001')).ok).toBe(false);
  expect((await codes.confirm('verification', 'a@example.test', '000002')).ok).toBe(false);
});

test('recuperación bcrypt y revocación simulada por versión, expiración y bloqueo de entorno', async () => {
  let instant = 1000000;
  const account = { verified: true, sessionVersion: 2 };
  const codes = createDevelopmentCodes({ accounts: new Map([['a@example.test', account]]), now: () => instant, randomInt: () => 10 });
  await codes.request('recovery', 'a@example.test');
  expect(await codes.confirm('recovery', 'a@example.test', '000010', 'clave larga ficticia')).toEqual({ ok: true });
  expect(await bcrypt.compare('clave larga ficticia', account.hash)).toBe(true);
  expect(account.sessionVersion).toBe(3);
  instant += 60000;
  await codes.request('recovery', 'a@example.test');
  instant += 900000;
  expect((await codes.confirm('recovery', 'a@example.test', '000010', 'clave larga ficticia')).ok).toBe(false);
  process.env.NODE_ENV = 'production';
  await expect(codes.request('recovery', 'a@example.test')).rejects.toThrow('Servicio no disponible');
  expect(() => createDevelopmentCodes({ accounts: new Map() })).toThrow();
});
