'use strict';

const { createCommitReconciliation, SQL } = require('../autenticacion/repositories/commit-reconciliation');

function fixture() {
  const ids = { sessionId: Buffer.alloc(16, 1), previousId: Buffer.alloc(16, 2),
    renewalId: Buffer.alloc(16, 3), renewalHash: Buffer.alloc(32, 4), userId: '9' };
  const state = { missing: false, mismatch: false, fail: false, revoked: false, family: false };
  const calls = [];
  const manager = { run: async (work) => work({ execute: async (sql, params) => {
    calls.push(sql);
    if (state.fail) throw new Error();
    if (sql === SQL.session) return [[{ id: ids.sessionId, usuario_id: '9', revocada_en: state.revoked ? new Date(0) : null }]];
    if (sql === SQL.rotationRenewal) {
      if (params[0].equals(ids.previousId)) return [[{ id: ids.previousId, sesion_id: ids.sessionId, utilizada_en: new Date(0) }]];
      return [state.missing ? [] : [{ id: ids.renewalId, sesion_id: ids.sessionId,
        secreto_hash: state.mismatch ? Buffer.alloc(32) : ids.renewalHash, utilizada_en: null }]];
    }
    if (sql === SQL.revokeSession) { const n = state.revoked ? 0 : 1; state.revoked = true; return [{ affectedRows: n }]; }
    if (sql === SQL.revokeFamily) { state.family = true; return [{ affectedRows: 1 }]; }
    throw new Error();
  } }) };
  return { ids, state, calls, reconciler: createCommitReconciliation({ manager }) };
}

test('sucesor identificado permite revocar familia, sin repetir rotación', async () => {
  const f = fixture();
  expect(await f.reconciler.reconcileRotation(f.ids)).toEqual({ status: 'revocacion_confirmada' });
  expect(f.state.revoked && f.state.family).toBe(true);
  expect(f.calls).toEqual([SQL.session, SQL.rotationRenewal, SQL.rotationRenewal, SQL.revokeSession, SQL.revokeFamily]);
  expect(await f.reconciler.reconcileRotation(f.ids)).toEqual({ status: 'revocacion_confirmada' });
});

test.each(['missing', 'mismatch', 'fail'])('%s es inconcluso, no presupone rollback', async (field) => {
  const f = fixture(); f.state[field] = true;
  expect(await f.reconciler.reconcileRotation(f.ids)).toEqual({ status: 'inconcluso' });
  expect(f.state.revoked || f.state.family).toBe(false);
});
