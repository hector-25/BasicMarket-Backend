'use strict';

const crypto = require('crypto');
const { createSessionsRepository, SQL } = require('../autenticacion/repositories/sessions');

const HOUR = 60 * 60 * 1000;
const fixed = new Date('2026-01-01T00:00:00.000Z');
const sessionId = 'ab'.repeat(16);

function makeConnection({ execute, release } = {}) {
  return {
    execute: execute || jest.fn().mockResolvedValue([[]]),
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: release || jest.fn(),
    destroy: jest.fn()
  };
}

function router(handlers) {
  return jest.fn(async (sql, params) => {
    for (const [needle, reply] of handlers) {
      if (sql.includes(needle)) return typeof reply === 'function' ? reply(params, sql) : reply;
    }
    return [[]];
  });
}

function repoWith(connection, options = {}) {
  return createSessionsRepository({
    getConnection: async () => connection,
    now: () => fixed,
    randomBytes: (size) => Buffer.alloc(size, 7),
    ...options
  });
}

describe('repositorio de sesiones', () => {
  test('crea sesión con id de 16 bytes y expiración acotada a 8 h', async () => {
    const connection = makeConnection();
    const repo = repoWith(connection);
    const session = await repo.createSession({ usuarioId: '7', ttlMs: 24 * HOUR });
    expect(session.sessionId).toBe('07'.repeat(16));
    expect(session.expiraEn.toISOString()).toBe('2026-01-01T08:00:00.000Z');
    expect(connection.execute).toHaveBeenCalledWith(SQL.insertSession,
      [Buffer.alloc(16, 7), '7', fixed, session.expiraEn]);
    expect(connection.release).toHaveBeenCalledTimes(1);
    expect(connection.destroy).not.toHaveBeenCalled();
  });

  test('respeta el límite absoluto y rechaza entradas inválidas', async () => {
    const connection = makeConnection();
    const repo = repoWith(connection);
    const limit = new Date(fixed.getTime() + 2 * HOUR);
    const session = await repo.createSession({ usuarioId: '7', ttlMs: 8 * HOUR, absoluteExpiresAt: limit });
    expect(session.expiraEn.toISOString()).toBe(limit.toISOString());
    const fallback = await repo.createSession({ usuarioId: 9 });
    expect(fallback.expiraEn.toISOString()).toBe('2026-01-01T08:00:00.000Z');
    for (const bad of [{ usuarioId: '0' }, { usuarioId: 'x' }, { usuarioId: '7', ttlMs: 0 },
      { usuarioId: '7', ttlMs: -1 }, { usuarioId: '7', ttlMs: 1.5 },
      { usuarioId: '7', absoluteExpiresAt: new Date('2025-12-31T00:00:00.000Z') }]) {
      await expect(repo.createSession(bad)).rejects.toThrow('Repositorio no disponible');
    }
  });

  test('busca sesión vigente con usuario y rol, y devuelve null si no hay fila', async () => {
    const row = {
      sesion_id: Buffer.from(sessionId, 'hex'), sesion_expira: new Date(fixed.getTime() + HOUR),
      usuario_id: '7', habilitado: 1, correo_verificado_en: fixed, rol: 'administrador'
    };
    const found = makeConnection({ execute: router([['FROM sesiones s', [[row]]]]) });
    const repo = repoWith(found);
    const active = await repo.findActiveSession(sessionId);
    expect(active).toMatchObject({
      sessionId,
      usuarioId: '7',
      user: { id: '7', habilitado: true, verificado: true, rol: 'administrador' }
    });
    expect(found.execute).toHaveBeenCalledWith(SQL.findActive, [Buffer.from(sessionId, 'hex'), fixed]);

    const missing = makeConnection({ execute: router([['FROM sesiones s', [[]]]]) });
    expect(await repoWith(missing).findActiveSession(sessionId)).toBeNull();

    const invalid = makeConnection();
    await expect(repoWith(invalid).findActiveSession('no-hex')).rejects.toThrow('Repositorio no disponible');
    expect(invalid.execute).not.toHaveBeenCalled();
  });

  test('revoca sesión y renovaciones en transacción, de forma idempotente', async () => {
    const first = makeConnection({ execute: router([
      ['UPDATE sesiones SET revocada_en', [{ affectedRows: 1 }]],
      ['UPDATE renovaciones_sesion SET revocada_en', [{ affectedRows: 3 }]]
    ]) });
    const repo = repoWith(first);
    expect(await repo.revokeSession(sessionId)).toEqual({ revoked: true });
    expect(first.beginTransaction).toHaveBeenCalledTimes(1);
    expect(first.commit).toHaveBeenCalledTimes(1);
    expect(first.execute).toHaveBeenCalledWith(SQL.revokeSession, [fixed, Buffer.from(sessionId, 'hex')]);
    expect(first.execute).toHaveBeenCalledWith(SQL.revokeRenewals, [fixed, Buffer.from(sessionId, 'hex')]);
    expect(first.release).toHaveBeenCalledTimes(1);

    const second = makeConnection({ execute: router([
      ['UPDATE sesiones SET revocada_en', [{ affectedRows: 0 }]],
      ['UPDATE renovaciones_sesion SET revocada_en', [{ affectedRows: 0 }]]
    ]) });
    expect(await repoWith(second).revokeSession(sessionId)).toEqual({ revoked: false });
    expect(second.commit).toHaveBeenCalledTimes(1);
  });

  test('emite renovación guardando solo SHA-256 y la expiración de la sesión', async () => {
    const expira = new Date(fixed.getTime() + 5 * HOUR);
    const connection = makeConnection({ execute: router([['SELECT expira_en FROM sesiones', [[{ expira_en: expira }]]]]) });
    const repo = repoWith(connection);
    const renewal = await repo.issueRenewal({ sessionId });
    expect(renewal.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(renewal.expiraEn).toEqual(expira);
    const insert = connection.execute.mock.calls.find(([sql]) => sql === SQL.insertRenewal);
    expect(insert).toBeDefined();
    const [id, session, hash, emitida, expiry] = insert[1];
    expect(Buffer.isBuffer(id) && id.length === 16).toBe(true);
    expect(session.equals(Buffer.from(sessionId, 'hex'))).toBe(true);
    expect(Buffer.isBuffer(hash) && hash.length === 32).toBe(true);
    expect(hash.equals(crypto.createHash('sha256').update(renewal.secret, 'utf8').digest())).toBe(true);
    expect(insert[1].includes(renewal.secret)).toBe(false);
    expect(emitida).toEqual(fixed);
    expect(expiry).toEqual(expira);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('no emite renovación si la sesión no está vigente', async () => {
    const connection = makeConnection({ execute: router([['SELECT expira_en FROM sesiones', [[]]]]) });
    expect(await repoWith(connection).issueRenewal({ sessionId })).toBeNull();
    expect(connection.execute.mock.calls.some(([sql]) => sql === SQL.insertRenewal)).toBe(false);
    expect(connection.commit).toHaveBeenCalledTimes(1);
  });

  test('consumo atómico: solo affectedRows=1 concede', async () => {
    const connection = makeConnection({ execute: router([
      ['FROM renovaciones_sesion WHERE secreto_hash', [[{ sesion_id: Buffer.from(sessionId, 'hex') }]]],
      ['UPDATE renovaciones_sesion r', [{ affectedRows: 1 }]]
    ]) });
    const repo = repoWith(connection);
    const secret = 'a'.repeat(43);
    expect(await repo.consumeRenewal({ token: secret })).toEqual({ ok: true, sessionId });
    const consume = connection.execute.mock.calls.find(([sql]) => sql === SQL.consumeRenewal);
    expect(consume[1]).toEqual([
      fixed,
      crypto.createHash('sha256').update(secret, 'utf8').digest(),
      Buffer.from(sessionId, 'hex'),
      fixed,
      fixed
    ]);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.execute.mock.calls.some(([sql]) => sql === SQL.revokeSession)).toBe(false);
  });

  test('reutilización revoca sesión y renovaciones y rechaza genéricamente', async () => {
    const connection = makeConnection({ execute: router([
      ['FROM renovaciones_sesion WHERE secreto_hash', [[{ sesion_id: Buffer.from(sessionId, 'hex') }]]],
      ['UPDATE renovaciones_sesion r', [{ affectedRows: 0 }]],
      ['UPDATE sesiones SET revocada_en', [{ affectedRows: 1 }]],
      ['UPDATE renovaciones_sesion SET revocada_en', [{ affectedRows: 2 }]]
    ]) });
    const repo = repoWith(connection);
    const result = await repo.consumeRenewal({ token: 'b'.repeat(43) });
    expect(result).toEqual({ ok: false, reason: 'reuse' });
    expect(connection.execute).toHaveBeenCalledWith(SQL.revokeSession, [fixed, Buffer.from(sessionId, 'hex')]);
    expect(connection.execute).toHaveBeenCalledWith(SQL.revokeRenewals, [fixed, Buffer.from(sessionId, 'hex')]);
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
  });

  test('token con forma inválida no consulta la base', async () => {
    const connection = makeConnection();
    const repo = repoWith(connection);
    for (const token of [undefined, null, '', 'corto', 'a'.repeat(44), 'a'.repeat(42), 123]) {
      expect(await repo.consumeRenewal({ token })).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(connection.execute).not.toHaveBeenCalled();
  });

  test('error de base: rollback, liberación y mensaje genérico', async () => {
    const connection = makeConnection({ execute: jest.fn().mockRejectedValue(new Error('SQL privado')) });
    await expect(repoWith(connection).revokeSession(sessionId)).rejects.toThrow('Repositorio no disponible');
    expect(connection.rollback).toHaveBeenCalledTimes(1);
    expect(connection.release).toHaveBeenCalledTimes(1);
    expect(connection.destroy).not.toHaveBeenCalled();

    const brokenRollback = makeConnection({ execute: jest.fn().mockRejectedValue(new Error('SQL privado')) });
    brokenRollback.rollback.mockRejectedValue(new Error('conexión perdida'));
    await expect(repoWith(brokenRollback).revokeSession(sessionId)).rejects.toThrow('Repositorio no disponible');
    expect(brokenRollback.destroy).toHaveBeenCalledTimes(1);
    expect(brokenRollback.release).not.toHaveBeenCalled();
  });

  test('fallo al obtener conexión no filtra detalles', async () => {
    const repo = createSessionsRepository({ getConnection: async () => { throw new Error('credenciales privadas'); } });
    await expect(repo.findActiveSession(sessionId)).rejects.toThrow('Repositorio no disponible');
  });

  test('commit incierto destruye la conexión sin rollback ni liberación', async () => {
    const connection = makeConnection();
    connection.commit.mockRejectedValue(new Error('detalle privado'));
    await expect(repoWith(connection).revokeSession(sessionId)).rejects.toThrow('Repositorio no disponible');
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.release).not.toHaveBeenCalled();
    expect(connection.destroy).toHaveBeenCalledTimes(1);
  });

  test('fallo de liberación después de commit confirmado no afirma rollback', async () => {
    const connection = makeConnection({ release: jest.fn().mockRejectedValue(new Error('fallo')) });
    await expect(repoWith(connection).revokeSession(sessionId)).resolves.toEqual({ revoked: false });
    expect(connection.commit).toHaveBeenCalledTimes(1);
    expect(connection.rollback).not.toHaveBeenCalled();
    expect(connection.destroy).toHaveBeenCalledTimes(1);
  });

  test('dos consumos concurrentes del mismo token: exactamente uno gana', async () => {
    const secret = 'c'.repeat(43);
    const state = { utilizada: false, revocada: false, sesionRevocada: false, renovacionesRevocadas: 0 };
    const execute = async (sql) => {
      if (sql.includes('FROM renovaciones_sesion WHERE secreto_hash')) {
        return [[{ sesion_id: Buffer.from(sessionId, 'hex') }]];
      }
      if (sql.includes('UPDATE renovaciones_sesion r')) {
        // Emula el UPDATE condicional atómico: comprobación y marca en un solo paso.
        if (state.utilizada || state.revocada || state.sesionRevocada) return [{ affectedRows: 0 }];
        state.utilizada = true;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('UPDATE sesiones SET revocada_en')) {
        state.sesionRevocada = true;
        return [{ affectedRows: 1 }];
      }
      if (sql.includes('UPDATE renovaciones_sesion SET revocada_en')) {
        state.renovacionesRevocadas += 1;
        return [{ affectedRows: 1 }];
      }
      return [[]];
    };
    const repo = createSessionsRepository({
      getConnection: async () => makeConnection({ execute }),
      now: () => fixed,
      randomBytes: (size) => Buffer.alloc(size, 7)
    });
    const results = await Promise.all([
      repo.consumeRenewal({ token: secret }),
      repo.consumeRenewal({ token: secret })
    ]);
    expect(results.filter((result) => result.ok === true)).toHaveLength(1);
    expect(results.filter((result) => result.ok === false && result.reason === 'reuse')).toHaveLength(1);
    expect(state.sesionRevocada).toBe(true);
  });
});
