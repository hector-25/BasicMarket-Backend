'use strict';

const jwt = require('jsonwebtoken');
const { createAccessToken, createSessionAccessToken, isSessionAccessToken } = require('../autenticacion/services/access-token');

const base = Date.parse('2026-01-01T00:00:00Z');
function fixture() {
  let time = base + 456;
  const adapter = createAccessToken({ key: Buffer.alloc(32, 7), issuer: 'ensayo', audience: 'ensayo', now: () => time });
  return { adapter, setTime: (value) => { time = value; } };
}

test('limita exp al segundo inferior de sesión y verifica firma y límite', () => {
  const { adapter } = fixture();
  const end = new Date(base + 300999);
  const token = adapter.signForSession('usuario', 'sesion', end);
  const claims = adapter.verifyForSession(token, end);
  expect(claims.exp).toBe(Math.floor(end.getTime() / 1000));
  expect(claims.exp * 1000).toBeLessThanOrEqual(end.getTime());
  expect(() => adapter.verifyForSession(token, new Date(base + 299999))).toThrow('Token inválido');
  expect(() => adapter.verifyForSession(`${token}x`, end)).toThrow('Token inválido');
});

test('máximo 15 minutos aunque sesión dure más', () => {
  const { adapter } = fixture(); const end = new Date(base + 3600000);
  const claims = adapter.verifyForSession(adapter.signForSession('usuario', 'sesion', end), end);
  expect(claims.exp - claims.iat).toBe(900);
});

test('rechaza sesión vencida o sin un segundo completo representable', () => {
  const { adapter } = fixture();
  for (const end of [new Date(base), new Date(base + 999), new Date(NaN), undefined, '2026-01-01']) {
    expect(() => adapter.signForSession('usuario', 'sesion', end)).toThrow('Token no disponible');
  }
});

test('expira en límite conservador y rechaza reloj inválido', () => {
  const f = fixture(); const end = new Date(base + 2001);
  const token = f.adapter.signForSession('usuario', 'sesion', end);
  f.setTime(base + 2000);
  expect(() => f.adapter.verifyForSession(token, end)).toThrow('Token inválido');
  f.setTime(NaN);
  expect(() => f.adapter.signForSession('usuario', 'sesion', end)).toThrow('Token no disponible');
  expect(() => f.adapter.verifyForSession(token, end)).toThrow('Token inválido');
});

test('verifica el límite incluso con JWT firmado por la misma clave de prueba', () => {
  const { adapter } = fixture(); const now = Math.floor(base / 1000);
  const token = jwt.sign({ sid: 'sesion', iat: now, exp: now + 901 }, Buffer.alloc(32, 7),
    { algorithm: 'HS256', issuer: 'ensayo', audience: 'ensayo', subject: 'usuario' });
  expect(() => adapter.verifyForSession(token, new Date(base + 3600000))).toThrow('Token inválido');
});

test('fachada explícita e inmutable solo ofrece métodos ligados a la sesión', () => {
  const facade = createSessionAccessToken({ key: Buffer.alloc(32, 7), issuer: 'ensayo',
    audience: 'ensayo', now: () => base + 456 });
  expect(isSessionAccessToken(facade)).toBe(true);
  expect(Reflect.ownKeys(facade)).toEqual(['signForSession', 'verifyForSession']);
  expect(facade.sign).toBeUndefined();
  expect(facade.verify).toBeUndefined();
  expect(Object.isFrozen(facade)).toBe(true);
  expect(() => { facade.signForSession = () => 'no'; }).toThrow(TypeError);
  const end = new Date(base + 300999);
  const token = facade.signForSession('usuario', 'sesion', end);
  expect(facade.verifyForSession(token, end).exp).toBe(Math.floor(end.getTime() / 1000));
  expect(() => facade.signForSession('usuario', 'sesion')).toThrow('Token no disponible');
  expect(() => facade.verifyForSession(token)).toThrow('Token inválido');
  expect(isSessionAccessToken({ ...facade })).toBe(false);
});
