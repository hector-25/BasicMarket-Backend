'use strict';

const { createCookies, REFRESH_PATH } = require('../autenticacion/http/cookies');
const { createCsrf } = require('../autenticacion/http/csrf');

describe('cookies de sesión', () => {
  const value = 'jwt.token-sintetico_1';
  const dev = createCookies({ env: {} });
  const prod = createCookies({ env: { NODE_ENV: 'production' } });

  test('access: HttpOnly, SameSite=Strict, Path=/ y Max-Age 900', () => {
    const cookie = dev.access(value);
    expect(cookie).toContain(`bm_access=${value}`);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('Max-Age=900');
    expect(cookie).not.toContain('Secure');
    expect(cookie).not.toContain('Domain');
  });

  test('refresh: Path acotado a /api/auth y Max-Age limitado a la sesión', () => {
    const cookie = dev.refresh('renovacion_sintetica', 3600);
    expect(cookie).toContain(`Path=${REFRESH_PATH}`);
    expect(cookie).toContain('Max-Age=3600');
    expect(cookie).toContain('HttpOnly');
    expect(dev.refresh('renovacion_sintetica', 999999)).toContain('Max-Age=28800');
    for (const seconds of [0, -1, NaN, 'x', undefined, null]) {
      expect(() => dev.refresh('renovacion_sintetica', seconds)).toThrow('Cookie no disponible');
    }
  });

  test('Secure solo con NODE_ENV=production y sin Domain', () => {
    expect(prod.access(value)).toContain('; Secure');
    expect(prod.refresh('renovacion_sintetica', 600)).toContain('; Secure');
    expect(dev.access(value)).not.toContain('Secure');
    expect(prod.access(value)).not.toContain('Domain');
  });

  test('cookie CSRF sin HttpOnly y limpieza con Max-Age=0', () => {
    const csrf = dev.csrf('a'.repeat(43));
    expect(csrf).toContain(`bm_csrf=${'a'.repeat(43)}`);
    expect(csrf).not.toContain('HttpOnly');
    expect(csrf).toContain('SameSite=Strict');
    for (const cleared of [dev.clearAccess(), dev.clearRefresh(), dev.clearCsrf()]) {
      expect(cleared).toContain('Max-Age=0');
    }
    expect(dev.clearRefresh()).toContain(`Path=${REFRESH_PATH}`);
  });

  test('rechaza valores y configuración inválidos', () => {
    for (const bad of ['', 'a;b', 'a b', 'a\nb', 'a,b', 'a"b', 123, null, undefined, 'a'.repeat(5000)]) {
      expect(() => dev.access(bad)).toThrow('Cookie no disponible');
    }
    expect(() => createCookies({ env: null })).toThrow('Configuración no disponible');
  });
});

describe('CSRF de doble submit', () => {
  test('genera 32 bytes en base64url', () => {
    const csrf = createCsrf();
    const token = csrf.generate();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(csrf.generate()).not.toBe(token);
  });

  test('verifica coincidencia exacta con longitud constante', () => {
    const csrf = createCsrf({ randomBytes: () => Buffer.alloc(32, 5) });
    const token = csrf.generate();
    const other = token.slice(0, 42) + (token[42] === 'A' ? 'B' : 'A');
    expect(csrf.verify(token, token)).toBe(true);
    expect(csrf.verify(token, other)).toBe(false);
  });

  test('rechaza ausencia, forma inválida y longitudes distintas', () => {
    const csrf = createCsrf();
    const token = csrf.generate();
    for (const pair of [[undefined, token], [token, undefined], [null, null], ['', ''], [123, token],
      [token, 123], [token, 'a'.repeat(42)], ['a'.repeat(44), 'a'.repeat(44)],
      [`${token.slice(0, 42)}!`, token], [token, `${token.slice(0, 42)};`]]) {
      expect(csrf.verify(pair[0], pair[1])).toBe(false);
    }
  });

  test('generador defectuoso no emite token', () => {
    expect(() => createCsrf({ randomBytes: () => Buffer.alloc(31) }).generate()).toThrow('CSRF no disponible');
    expect(() => createCsrf({ randomBytes: null })).toThrow('CSRF no disponible');
  });
});
