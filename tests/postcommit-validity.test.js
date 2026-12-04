'use strict';

const { confirmPostcommit, SQL } = require('../autenticacion/repositories/postcommit-validity');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

const base = Date.parse('2026-01-01T00:00:00Z');
function fixture() {
  const input = { sessionId: Buffer.alloc(16, 1), renewalId: Buffer.alloc(16, 2), renewalHash: Buffer.alloc(32, 3),
    userId: '12', notBefore: new Date(base), deadline: new Date(base + 30000), expiresAt: new Date(base + 60000) };
  const state = { at: base + 1000, fail: null, commitUnknown: false, expireInCommit: false, commits: 0, row: {
    sesion_id: input.sessionId, usuario_id: input.userId, creada_en: new Date(base), sesion_expira: input.expiresAt,
    sesion_revocada: null, renovacion_id: input.renewalId, renovacion_sesion: input.sessionId, secreto_hash: input.renewalHash,
    emitida_en: new Date(base), renovacion_expira: input.expiresAt, utilizada_en: null, renovacion_revocada: null
  } };
  const leases = [];
  const provider = { acquire: async () => {
    const connection = { beginTransaction: jest.fn(), rollback: jest.fn(), execute: jest.fn(async (sql) => {
      if (state.fail === sql) throw new Error('privado');
      if (sql === SQL.rows) return [state.row ? [state.row] : []];
      if (sql === SQL.validity && state.badValidity) return state.badValidity;
      if (sql === SQL.validity) return [[{ sesion_vigente: state.sessionFlag === undefined ? 1 : state.sessionFlag,
        renovacion_vigente: state.renewalFlag === undefined ? 1 : state.renewalFlag }]];
      if (sql === SQL.utcNow) return [[{ ahora_utc: state.at === null ? null : new Date(state.at) }]];
      throw new Error('inesperado');
    }), commit: jest.fn(async () => {
      if (state.commitUnknown) throw new Error('privado');
      state.commits++;
      if (state.expireInCommit) state.at = base + 30000;
    }) };
    const lease = { connection, cleanExclusiveUtc: true, destroy: jest.fn(), release: jest.fn() };
    leases.push(lease); return lease;
  } };
  const manager = createTransactionManager({ provider, timeoutMs: 1000 });
  return { input: { ...input, manager }, state, leases };
}

test('comprobar filas y reloj bajo bloqueo requiere commit confirmado de la lectura', async () => {
  const f = fixture(); expect(await confirmPostcommit(f.input)).toBe(true);
  expect(f.state.commits).toBe(1);
  expect(f.leases[0].connection.execute.mock.calls).toEqual([
    [SQL.rows, [f.input.sessionId, f.input.renewalId]], [SQL.validity, [f.input.sessionId, f.input.renewalId]], [SQL.utcNow, []]
  ]);
  expect(SQL.rows).toContain('FOR SHARE');
});

test.each(['sesion_revocada', 'renovacion_revocada', 'utilizada_en'])('%s deniega', async (field) => {
  const f = fixture(); f.state.row[field] = new Date(base);
  expect(await confirmPostcommit(f.input)).toBe(false);
  expect(f.state.commits).toBe(1);
});

test.each(['sesion_id', 'renovacion_id', 'renovacion_sesion', 'secreto_hash', 'usuario_id', 'sesion_expira'])
('dato incoherente %s deniega', async (field) => {
  const f = fixture();
  f.state.row[field] = field === 'usuario_id' ? '13' : field === 'sesion_expira' ? new Date(base + 70000) : Buffer.alloc(field === 'secreto_hash' ? 32 : 16, 9);
  expect(await confirmPostcommit(f.input)).toBe(false);
});

test.each(['ausente', 'reloj inválido', 'reloj atrasado', 'límite', 'sesión vencida', 'renovación vencida'])
('estado %s deniega', async (kind) => {
  const f = fixture();
  if (kind === 'ausente') f.state.row = null;
  if (kind === 'reloj inválido') f.state.at = null;
  if (kind === 'reloj atrasado') f.state.at = base - 1;
  if (kind === 'límite') f.state.at = base + 30000;
  if (kind === 'sesión vencida') { f.state.at = base + 60000; f.input.deadline = new Date(base + 90000); }
  if (kind === 'renovación vencida') f.state.row.renovacion_expira = new Date(base + 1000);
  expect(await confirmPostcommit(f.input)).toBe(false);
  expect(f.state.commits).toBe(1);
});

test.each([SQL.rows, SQL.validity, SQL.utcNow])('error de lectura falla cerrado y revierte', async (sql) => {
  const f = fixture(); f.state.fail = sql;
  expect(await confirmPostcommit(f.input)).toBe(false);
  expect(f.leases[0].connection.rollback).toHaveBeenCalledTimes(1);
});

test.each(['sessionFlag', 'renewalFlag'])('flag MySQL %s acepta solo 1 o cadena 1', async (field) => {
  const valid = fixture(); valid.state[field] = '1';
  expect(await confirmPostcommit(valid.input)).toBe(true);
  for (const value of [0, null, true, '0', '01', 2]) {
    const f = fixture(); f.state[field] = value;
    expect(await confirmPostcommit(f.input)).toBe(false);
  }
});

test('comparación SQL de microsegundos se evalúa después del primer lock', async () => {
  const f = fixture(); f.state.sessionFlag = 0;
  expect(await confirmPostcommit(f.input)).toBe(false);
  expect(f.leases[0].connection.execute.mock.calls.map(([sql]) => sql)).toEqual([SQL.rows, SQL.validity]);
  expect(SQL.validity).toContain('s.expira_en > UTC_TIMESTAMP(6)');
  expect(SQL.validity).toContain('r.expira_en > UTC_TIMESTAMP(6)');
  expect(SQL.validity).toContain('FOR SHARE');
});

test.each([[], [[]], [[{}]], [[{ sesion_vigente: 1 }]], [[null]]].map((value) => ({ value })))('respuesta de vigencia malformada falla cerrado', async ({ value }) => {
  const f = fixture(); f.state.badValidity = value;
  expect(await confirmPostcommit(f.input)).toBe(false);
});

test.each(['sessionFlag', 'renewalFlag'])('resultado SQL vencido %s prevalece sobre fechas Date aparentemente vigentes', async (field) => {
  const f = fixture(); f.state[field] = 0;
  expect(f.state.row.sesion_expira.getTime()).toBeGreaterThan(f.state.at);
  expect(f.state.row.renovacion_expira.getTime()).toBeGreaterThan(f.state.at);
  expect(await confirmPostcommit(f.input)).toBe(false);
});

test('commit incierto de la lectura falla cerrado y destruye', async () => {
  const f = fixture(); f.state.commitUnknown = true;
  expect(await confirmPostcommit(f.input)).toBe(false);
  expect(f.leases[0].destroy).toHaveBeenCalledTimes(1);
});

test('la comprobación no garantiza vigencia durante su propio commit', async () => {
  const f = fixture(); f.state.expireInCommit = true;
  expect(await confirmPostcommit(f.input)).toBe(true);
  expect(f.state.at).toBe(f.input.deadline.getTime());
});
