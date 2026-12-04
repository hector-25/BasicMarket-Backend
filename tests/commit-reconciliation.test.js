'use strict';

const { createCommitReconciliation, SQL } = require('../autenticacion/repositories/commit-reconciliation');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

const ids = { sessionId: Buffer.alloc(16, 1), renewalId: Buffer.alloc(16, 2), correlationId: Buffer.alloc(16, 3) };

function fixture() {
  const state = { exists: true, renewalExists: true, auditExists: true, mismatch: false,
    revoked: false, family: false, fail: null, unknown: false };
  const leases = [];
  const provider = { acquire: async () => {
    const changes = {};
    const connection = {
      beginTransaction: jest.fn(), rollback: jest.fn(),
      commit: jest.fn(async () => {
        if (state.unknown) throw new Error('privado');
        Object.assign(state, changes);
      }),
      execute: jest.fn(async (sql) => {
        if (sql === state.fail) throw new Error('privado');
        if (sql === SQL.session) return [state.exists ? [{ id: ids.sessionId, usuario_id: '9', revocada_en: state.revoked ? new Date('2026-01-01T00:00:00Z') : null }] : []];
        if (sql === SQL.renewal) return [state.renewalExists ? [{ id: ids.renewalId, sesion_id: state.mismatch ? Buffer.alloc(16, 7) : ids.sessionId }] : []];
        if (sql === SQL.audit) return [state.auditExists ? [{ sujeto_usuario_id: '9', accion: 'inicio_sesion', resultado: 'exito' }] : []];
        if (sql === SQL.revokeSession) { changes.revoked = true; return [{ affectedRows: state.revoked ? 0 : 1 }]; }
        if (sql === SQL.revokeFamily) { changes.family = true; return [{ affectedRows: state.family ? 0 : 1 }]; }
        throw new Error('inesperado');
      })
    };
    const lease = { connection, cleanExclusiveUtc: true, destroy: jest.fn(), release: jest.fn() };
    leases.push(lease); return lease;
  } };
  const manager = createTransactionManager({ provider, timeoutMs: 1000 });
  return { state, leases, manager, reconciler: createCommitReconciliation({ manager }) };
}

test('commit incierto destruye conexión y reconciliación bloquea y revoca en otra', async () => {
  const f = fixture(); f.state.unknown = true;
  await expect(f.manager.run(async () => {})).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  expect(f.leases[0].destroy).toHaveBeenCalledTimes(1);
  f.state.unknown = false;
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'revocacion_confirmada' });
  expect(f.leases).toHaveLength(2);
  expect(f.leases[0].connection).not.toBe(f.leases[1].connection);
  expect(f.state.revoked && f.state.family).toBe(true);
  expect(f.leases[1].connection.execute.mock.calls.map(([sql]) => sql)).toEqual([
    SQL.session, SQL.renewal, SQL.audit, SQL.revokeSession, SQL.revokeFamily
  ]);
  expect(SQL.session).toContain('FOR UPDATE');
  expect(SQL.renewal).toContain('FOR UPDATE');
  expect(SQL.audit).toContain('FOR SHARE');
});

test('repetir la revocación es idempotente', async () => {
  const f = fixture();
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'revocacion_confirmada' });
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'revocacion_confirmada' });
});

test.each(['exists', 'renewalExists', 'auditExists'])('ausencia de %s es inconclusa', async (field) => {
  const f = fixture(); f.state[field] = false;
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'inconcluso' });
  expect(f.state.revoked || f.state.family).toBe(false);
});

test('identidades incompatibles no revocan', async () => {
  const f = fixture(); f.state.mismatch = true;
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'inconcluso' });
  expect(f.state.revoked).toBe(false);
});

test.each([SQL.session, SQL.renewal, SQL.audit, SQL.revokeSession, SQL.revokeFamily])('fallo de consulta o escritura es inconcluso', async (sql) => {
  const f = fixture(); f.state.fail = sql;
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'inconcluso' });
  expect(f.state.revoked || f.state.family).toBe(false);
  expect(f.leases[0].connection.rollback).toHaveBeenCalledTimes(1);
});

test('commit incierto de revocación también es inconcluso y destruye', async () => {
  const f = fixture(); f.state.unknown = true;
  expect(await f.reconciler.reconcileLogin(ids)).toEqual({ status: 'inconcluso' });
  expect(f.leases[0].destroy).toHaveBeenCalledTimes(1);
  expect(f.leases[0].connection.rollback).not.toHaveBeenCalled();
});

test('IDs inválidos no abren conexión', async () => {
  const f = fixture();
  expect(await f.reconciler.reconcileLogin({ ...ids, correlationId: Buffer.alloc(15) })).toEqual({ status: 'inconcluso' });
  expect(f.leases).toHaveLength(0);
});
