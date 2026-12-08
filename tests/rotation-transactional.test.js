'use strict';

const crypto = require('crypto');
const { createTransactionalRotation, SQL } = require('../autenticacion/repositories/rotation-transactional');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');
const { SQL: P } = require('../autenticacion/repositories/postcommit-validity');

const t = Date.parse('2026-01-01T00:00:00Z');
const sid = Buffer.alloc(16, 1);
const old = Buffer.alloc(32, 4).toString('base64url');
function fixture(permitirClienteNoVerificado = false) {
  const state = { time: t, lockAdvance: 0, insertAdvance: 0, badClock: false, failRevokeFamily: false,
    failInsert: false, uncertain: false, postCommitUnknown: false, expireCommit: false, used: false, postMissing: false, postClockFail: false,
    revoked: false, family: false, successor: null, pending: null, commits: 0, rollbacks: 0 };
  const user = { id: '9', habilitado: 1, correo_verificado_en: new Date(t - 100), rol: 'administrador' };
  const session = { id: sid, usuario_id: '9', expira_en: new Date(t + 60000), revocada_en: null };
  const renewal = { id: Buffer.alloc(16, 2), sesion_id: sid, emitida_en: new Date(t - 100),
    expira_en: new Date(t + 30000), utilizada_en: null, revocada_en: null };
  const leases = [];
  const provider = { acquire: async () => {
    const pending = {};
    const connection = { beginTransaction: jest.fn(), execute: jest.fn(async (sql, args) => {
      if (sql === SQL.locate) return [[{ sesion_id: sid, usuario_id: '9' }]];
      if (sql === SQL.lockUser) return [[user]];
      if (sql === SQL.lockSession) return [[{ ...session, revocada_en: state.revoked ? new Date(t) : session.revocada_en }]];
      if (sql === SQL.lockRenewal) { state.time += state.lockAdvance; return [[{ ...renewal, utilizada_en: state.used ? new Date(t) : renewal.utilizada_en }]]; }
      if (sql === SQL.utcNow) return [[{ ahora_utc: state.badClock || (state.postClockFail && state.commits >= 1) ? null : new Date(state.time) }]];
      if (sql === P.rows) {
        if (state.postMissing || !state.successor) return [[]];
        const r = state.successor;
        return [[{ sesion_id: sid, usuario_id: '9', creada_en: new Date(t - 1000), sesion_expira: session.expira_en,
          sesion_revocada: state.revoked ? new Date(t) : null, renovacion_id: r[0], renovacion_sesion: r[1], secreto_hash: r[2],
          emitida_en: r[3], renovacion_expira: r[4], utilizada_en: null, renovacion_revocada: state.family ? new Date(t) : null }]];
      }
      if (sql === P.validity) return [[{ sesion_vigente: 1, renovacion_vigente: 1 }]];
      if (sql === SQL.consume) { pending.used = true; return [{ affectedRows: 1 }]; }
      if (sql === SQL.insert) { if (state.failInsert) throw new Error('privado'); pending.successor = args; state.time += state.insertAdvance; return [{ affectedRows: 1 }]; }
      if (sql === SQL.revokeSession) { pending.revoked = true; return [{ affectedRows: 1 }]; }
      if (sql === SQL.revokeFamily) { if (state.failRevokeFamily) throw new Error('privado'); pending.family = true; return [{ affectedRows: 1 }]; }
      throw new Error('unexpected');
    }), commit: jest.fn(async () => {
      if (state.uncertain || (state.postCommitUnknown && state.commits === 1)) throw new Error('privado');
      Object.assign(state, pending); state.commits++;
      if (state.expireCommit) state.time = t + 30000;
    }), rollback: jest.fn(async () => { state.rollbacks++; }) };
    const lease = { cleanExclusiveUtc: true, connection, release: jest.fn(), destroy: jest.fn() };
    leases.push(lease); return lease;
  } };
  const manager = createTransactionManager({ provider, timeoutMs: 1000 });
  const now = jest.fn(() => new Date(t + 365 * 24 * 60 * 60 * 1000));
  const repo = createTransactionalRotation({ manager, now, permitirClienteNoVerificado,
    randomBytes: (n) => Buffer.alloc(n, 8) });
  return { state, user, session, renewal, repo, leases, now };
}

test('consume e inserta sucesor con hash en una sola transacción', async () => {
  const f = fixture(); const result = await f.repo.rotate(old);
  expect(result.ok).toBe(true);
  expect(f.state.used).toBe(true);
  expect(f.state.commits).toBe(2);
  expect(f.leases[1].connection).not.toBe(f.leases[0].connection);
  expect(f.now).not.toHaveBeenCalled();
  expect(f.state.successor[2]).toEqual(crypto.createHash('sha256').update(result.renewal).digest());
  expect(f.state.successor).not.toContain(result.renewal);
  const executed = f.leases[0].connection.execute.mock.calls.map(([sql]) => sql);
  expect(executed).toEqual([SQL.locate, SQL.lockUser, SQL.lockSession, SQL.lockRenewal, SQL.utcNow, SQL.consume, SQL.insert, SQL.utcNow]);
});

test('repartidor verificado renueva transaccionalmente', async () => {
  const f = fixture(); f.user.rol = 'repartidor';
  const result = await f.repo.rotate(old);
  expect(result.ok).toBe(true); expect(result.role).toBe('repartidor');
  expect(f.state.used).toBe(true);
});

test('candidato permite rotación de cliente no verificado pero no de personal', async () => {
  const f = fixture(true); f.user.rol = 'cliente'; f.user.correo_verificado_en = null;
  expect((await f.repo.rotate(old)).ok).toBe(true);
  const staff = fixture(true); staff.user.rol = 'cajero'; staff.user.correo_verificado_en = null;
  expect((await staff.repo.rotate(old)).ok).toBe(false);
});

test('reuso confirma revocación de sesión y familia sin lanzar', async () => {
  const f = fixture(); f.state.used = true;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.revoked).toBe(true); expect(f.state.family).toBe(true);
  expect(f.state.commits).toBe(1); expect(f.state.rollbacks).toBe(0);
});

test.each(['deshabilitado', 'rol', 'verificación', 'sesión vencida', 'renovación vencida'])
('estado inválido %s revoca sin emitir', async (kind) => {
  const f = fixture();
  if (kind === 'deshabilitado') f.user.habilitado = 0;
  if (kind === 'rol') f.user.rol = 'desconocido';
  if (kind === 'verificación') f.user.correo_verificado_en = null;
  if (kind === 'sesión vencida') f.session.expira_en = new Date(t);
  if (kind === 'renovación vencida') f.renewal.expira_en = new Date(t);
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.revoked && f.state.family).toBe(true);
});

test('fallo de inserción revierte consumo y no devuelve secreto', async () => {
  const f = fixture(); f.state.failInsert = true;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.used).toBe(false); expect(f.state.rollbacks).toBe(1);
});

test('commit incierto destruye conexión, no hace rollback ni emite', async () => {
  const f = fixture(); f.state.uncertain = true;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.leases[0].destroy).toHaveBeenCalled();
  expect(f.leases[0].connection.rollback).not.toHaveBeenCalled();
});

test('si vence durante commit confirmado no emite ni afirma rollback', async () => {
  const f = fixture(); f.state.expireCommit = true;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.commits).toBe(2); expect(f.state.used).toBe(true); expect(f.leases[0].connection.rollback).not.toHaveBeenCalled();
});

test('token inválido no adquiere conexión', async () => {
  const f = fixture(); expect(await f.repo.rotate('invalido')).toEqual({ ok: false });
  expect(f.leases).toHaveLength(0);
});

test('dos solicitudes simuladas serializadas: una rota y reuso revoca familia', async () => {
  let used = false; let revoked = false; let family = false; let tail = Promise.resolve();
  const tx = { execute: async (sql, args) => {
    if (sql === SQL.locate) return [[{ sesion_id: sid, usuario_id: '9' }]];
    if (sql === SQL.lockUser) return [[{ id: '9', habilitado: 1, correo_verificado_en: new Date(t - 100), rol: 'cajero' }]];
    if (sql === SQL.lockSession) return [[{ id: sid, usuario_id: '9', expira_en: new Date(t + 60000), revocada_en: revoked ? new Date(t) : null }]];
    if (sql === SQL.lockRenewal) return [[{ id: Buffer.alloc(16, 2), sesion_id: sid, emitida_en: new Date(t - 100), expira_en: new Date(t + 30000), utilizada_en: used ? new Date(t) : null, revocada_en: null }]];
    if (sql === SQL.utcNow) return [[{ ahora_utc: new Date(t) }]];
    if (sql === P.rows) return [[{ sesion_id: sid, usuario_id: '9', creada_en: new Date(t - 1000), sesion_expira: new Date(t + 60000),
      sesion_revocada: revoked ? new Date(t) : null, renovacion_id: args[1], renovacion_sesion: sid,
      secreto_hash: crypto.createHash('sha256').update(Buffer.alloc(32, 8).toString('base64url')).digest(),
      emitida_en: new Date(t), renovacion_expira: new Date(t + 60000), utilizada_en: null, renovacion_revocada: null }]];
    if (sql === P.validity) return [[{ sesion_vigente: 1, renovacion_vigente: 1 }]];
    if (sql === SQL.consume) used = true;
    if (sql === SQL.revokeSession) revoked = true;
    if (sql === SQL.revokeFamily) family = true;
    return [{ affectedRows: 1 }];
  } };
  const manager = { run: (work) => {
    const result = tail.then(() => work(tx));
    tail = result.then(() => {}, () => {});
    return result;
  } };
  const repo = createTransactionalRotation({ manager, now: () => new Date(t), randomBytes: (n) => Buffer.alloc(n, 8) });
  const results = await Promise.all([repo.rotate(old), repo.rotate(old)]);
  // El reuso puede revocar antes de la lectura postcommit del primer caller.
  expect(results.filter((r) => r.ok).length).toBeLessThanOrEqual(1);
  expect(results.filter((r) => !r.ok).length).toBeGreaterThanOrEqual(1);
  expect(revoked && family).toBe(true);
});

test.each(['postMissing', 'postClockFail'])('fallo postcommit %s no entrega renovación', async (field) => {
  const f = fixture(); f.state[field] = true;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.commits).toBe(2);
  expect(f.state.used).toBe(true);
});

test('commit incierto de lectura postcommit no entrega renovación', async () => {
  const f = fixture(); f.state.postCommitUnknown = true;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.used).toBe(true);
  expect(f.leases[1].destroy).toHaveBeenCalledTimes(1);
});

test('renovación que vence esperando lock revoca familia sin consumir ni emitir', async () => {
  const f = fixture(); f.state.lockAdvance = 30000;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.revoked && f.state.family).toBe(true);
  const calls = f.leases[0].connection.execute.mock.calls;
  const statements = calls.map(([sql]) => sql);
  expect(statements.indexOf(SQL.lockRenewal)).toBeLessThan(statements.indexOf(SQL.utcNow));
  expect(statements).not.toContain(SQL.consume);
  expect(calls.find(([sql]) => sql === SQL.revokeSession)[1][0]).toEqual(new Date(t + 30000));
});

test('expiración durante escrituras revierte consumo y sucesor', async () => {
  const f = fixture();
  f.state.insertAdvance = 30000;
  expect(await f.repo.rotate(old)).toEqual({ ok: false });
  expect(f.state.rollbacks).toBe(1);
  expect(f.state.used).toBe(false);
});

test('reloj inválido y fallo de revocación cierran sin emitir', async () => {
  const first = fixture(); first.state.badClock = true;
  expect(await first.repo.rotate(old)).toEqual({ ok: false });
  expect(first.state.rollbacks).toBe(1);
  const second = fixture(); second.state.used = true; second.state.failRevokeFamily = true;
  expect(await second.repo.rotate(old)).toEqual({ ok: false });
  expect(second.state.rollbacks).toBe(1);
  expect(second.state.revoked).toBe(false);
});
