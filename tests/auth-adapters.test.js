'use strict';

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { createPasswordVerifier } = require('../autenticacion/services/password-verifier');
const { createAccessToken } = require('../autenticacion/services/access-token');
const { unavailableSessions, unavailableAttempts } = require('../autenticacion/services/security-ports');
const { createUsersRepository } = require('../autenticacion/repositories/users');

describe('adaptadores RF-01 aislados', () => {
  const key = Buffer.alloc(32, 42);
  const options = { key, issuer: 'test-issuer', audience: 'test-audience' };
  let hash;
  beforeAll(async () => { hash = await bcrypt.hash('sintetica', 4); });

  test('bcrypt real, Unicode, ausente y límite por bytes sin truncar', async () => {
    const verifier = createPasswordVerifier({ dummyHash: hash });
    expect(await verifier.verify('sintetica', hash)).toBe(true);
    expect(await verifier.verify('incorrecta', hash)).toBe(false);
    expect(await verifier.verify('sintetica', null)).toBe(false);
    const unicode = 'á'.repeat(36);
    const unicodeHash = await bcrypt.hash(unicode, 4);
    expect(await verifier.verify(unicode, unicodeHash)).toBe(true);
    expect(await verifier.verify(unicode + 'a', unicodeHash)).toBe(false);
    expect(() => createPasswordVerifier({ dummyHash: 'invalido' })).toThrow();
  });

  test('JWT firmado y verificado, con configuración y claims obligatorios', () => {
    const tokens = createAccessToken(options);
    const token = tokens.sign('usuario-sintetico', 'sesión sintética');
    const claims = tokens.verify(token);
    expect(claims.exp - claims.iat).toBe(900);
    expect(claims.sub).toBe('usuario-sintetico');
    expect(claims.sid).toBe('sesión sintética');
    expect(() => createAccessToken({ ...options, key: Buffer.alloc(31) })).toThrow();
    expect(() => createAccessToken({ ...options, audience: '' })).toThrow();
    expect(() => createAccessToken({ ...options, issuer: 'otro' }).verify(token)).toThrow('Token inválido');
    expect(() => createAccessToken({ ...options, audience: 'otro' }).verify(token)).toThrow('Token inválido');
    const now = Math.floor(Date.now() / 1000);
    const missingIat = jwt.sign({ sid: 'sesión', exp: now + 100 }, key, { algorithm: 'HS256', issuer: options.issuer,
      audience: options.audience, subject: 'test', noTimestamp: true });
    expect(() => tokens.verify(missingIat)).toThrow('Token inválido');
    for (const payload of [{ iat: now + 10, exp: now + 100 },
      { iat: now - 901, exp: now + 10 }, { iat: now, exp: now + 901 }, { iat: now }]) {
      const invalid = jwt.sign({ ...payload, sid: 'sesión' }, key, { algorithm: 'HS256', issuer: options.issuer, audience: options.audience, subject: 'test' });
      expect(() => tokens.verify(invalid)).toThrow('Token inválido');
    }
    const other = jwt.sign({ sub: 'test', sid: 'sesión' }, key, { algorithm: 'HS384', issuer: options.issuer, audience: options.audience, expiresIn: 900 });
    expect(() => tokens.verify(other)).toThrow('Token inválido');
    expect(() => tokens.verify(token + 'x')).toThrow('Token inválido');
  });

  test('sid explícito obligatorio al firmar y verificar', () => {
    const tokens = createAccessToken(options);
    for (const sid of [undefined, null, 123, {}, '', '  ']) {
      expect(() => tokens.sign('usuario-sintetico', sid)).toThrow('Token no disponible');
      const payload = { sub: 'usuario-sintetico' };
      if (sid !== undefined) payload.sid = sid;
      const token = jwt.sign(payload, key, { algorithm: 'HS256', issuer: options.issuer,
        audience: options.audience, expiresIn: 900 });
      expect(() => tokens.verify(token)).toThrow('Token inválido');
    }
  });

  test('consulta preparada y liberación sin interpolación', async () => {
    const connection = { execute: jest.fn().mockResolvedValue([[{ id: '1', correo_normalizado: 'x', habilitado: 1,
      correo_verificado_en: new Date(), rol: 'cajero', hash_bcrypt: hash }]]), release: jest.fn(), destroy: jest.fn() };
    const repo = createUsersRepository({ getConnection: async () => connection });
    const email = "x' OR 1=1 --";
    expect(await repo.findByEmail(email)).toMatchObject({ id: '1', habilitado: true, verificado: true, rol: 'cajero' });
    expect(connection.execute.mock.calls[0][0]).not.toContain(email);
    expect(connection.execute.mock.calls[0][1]).toEqual([email]);
    expect(connection.release).toHaveBeenCalledTimes(1);
    expect(connection.destroy).not.toHaveBeenCalled();
  });

  test('errores de repositorio se sanitizan y destruyen la conexión', async () => {
    const connection = { execute: jest.fn().mockRejectedValue(new Error('detalle privado')), destroy: jest.fn() };
    const repo = createUsersRepository({ getConnection: async () => connection });
    await expect(repo.findByEmail('x')).rejects.toThrow('Repositorio no disponible');
    expect(connection.destroy).toHaveBeenCalledTimes(1);
    const brokenRelease = { execute: async () => [[]], release: () => { throw Error('privado'); }, destroy: jest.fn() };
    await expect(createUsersRepository({ getConnection: async () => brokenRelease }).findByEmail('x')).rejects.toThrow('Repositorio no disponible');
    expect(brokenRelease.destroy).toHaveBeenCalled();
    await expect(createUsersRepository({ getConnection: async () => { throw Error('privado'); } }).findByEmail('x')).rejects.toThrow('Repositorio no disponible');
  });

  test('sesiones y control de intentos no disponibles nunca autorizan', () => {
    for (const port of [unavailableSessions, unavailableAttempts]) {
      for (const operation of Object.values(port)) expect(() => operation()).toThrow('Servicio no disponible');
    }
  });
});
