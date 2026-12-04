'use strict';

const { SQL: login } = require('../autenticacion/repositories/verified-session-transactional');
const { SQL: rotation } = require('../autenticacion/repositories/rotation-transactional');
const { SQL: reconcile } = require('../autenticacion/repositories/commit-reconciliation');

test.each([login.lockUser, rotation.lockUser])('bloquea usuario en exclusivo y rol en compartido', sql => {
  expect(sql).toContain('FOR UPDATE OF u FOR SHARE OF r');
});

test('reconciliación lee auditoría sin requerir bloqueo exclusivo', () => {
  expect(reconcile.audit).toContain('FOR SHARE');
  expect(reconcile.audit).not.toContain('FOR UPDATE');
  expect(reconcile.audit).toMatch(/WHERE correlacion_id = \?/);
});
