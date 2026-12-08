'use strict';

const { createVerifiedSessionTransaction, SQL } = require('../autenticacion/repositories/verified-session-transactional');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

const at = new Date('2026-01-01T00:00:00.000Z');
const hash = '$2b$10$' + 'a'.repeat(53);
function fixture() {
  const snapshot = { id: '12', correo: 'persona@example.test', hash, rol: 'administrador', cambiadoEn: new Date(at.getTime() - 1000) };
  const args = { snapshot, attempt: { correo: snapshot.correo, ip: '192.0.2.1', solicitudId: Buffer.alloc(16, 1) },
    reservationExpiresAt: new Date(at.getTime() + 30000), sessionId: Buffer.alloc(16, 2),
    renewalId: Buffer.alloc(16, 3), renewalHash: Buffer.alloc(32, 4), expiresAt: new Date(at.getTime() + 3600000) };
  const user = { id: '12', correo_normalizado: snapshot.correo, habilitado: 1, rol: snapshot.rol,
    correo_verificado_en: new Date(at.getTime() - 1000) };
  const credential = { hash_bcrypt: hash, cambiado_en: snapshot.cambiadoEn };
  const attempts = { confirm: jest.fn().mockResolvedValue({ confirmed: true }) };
  const tx = { execute: jest.fn(async (sql) => {
    if (sql === SQL.lockUser) return [[user]];
    if (sql === SQL.lockCredential) return [[credential]];
    if (sql === SQL.utcNow) return [[{ ahora_utc: new Date(at) }]];
    return [{ affectedRows: 1 }];
  }) };
  const repo = createVerifiedSessionTransaction({ attempts, now: () => new Date(at) });
  return { snapshot, args, user, credential, attempts, tx, repo };
}

test('requiere puerto de intentos y confirma antes de leer bajo lock y crear sesión', async () => {
  expect(() => createVerifiedSessionTransaction({ now: () => at })).toThrow();
  const f = fixture();
  await expect(f.repo.create(f.tx, f.args)).resolves.toEqual({ prepared: true });
  expect(f.attempts.confirm).toHaveBeenCalledWith(f.tx, f.args.attempt, 'exito');
  expect(f.attempts.confirm.mock.invocationCallOrder[0]).toBeLessThan(f.tx.execute.mock.invocationCallOrder[0]);
  expect(f.tx.execute.mock.calls.map(([sql]) => sql)).toEqual([
    SQL.lockUser, SQL.lockCredential, SQL.utcNow, SQL.insertSession, SQL.insertRenewal, SQL.audit, SQL.utcNow
  ]);
  expect(f.tx.execute.mock.calls[4][1][2]).toBe(f.args.renewalHash);
  expect(SQL.lockUser).toContain('FOR UPDATE');
  expect(SQL.lockCredential).toContain('FOR UPDATE');
});

test.each(['hash', 'fecha credencial', 'rol', 'usuario', 'correo', 'deshabilitado', 'no verificado', 'verificación futura'])
('deniega cambio o estado inválido bajo lock: %s', async (kind) => {
  const f = fixture();
  if (kind === 'hash') f.credential.hash_bcrypt = '$2b$10$' + 'b'.repeat(53);
  if (kind === 'fecha credencial') f.credential.cambiado_en = at;
  if (kind === 'rol') f.user.rol = 'cajero';
  if (kind === 'usuario') f.user.id = '13';
  if (kind === 'correo') f.user.correo_normalizado = 'otro@example.test';
  if (kind === 'deshabilitado') f.user.habilitado = 0;
  if (kind === 'no verificado') f.user.correo_verificado_en = null;
  if (kind === 'verificación futura') f.user.correo_verificado_en = new Date(at.getTime() + 1);
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow('Autenticación no disponible');
  expect(f.tx.execute.mock.calls.map(([sql]) => sql)).not.toContain(SQL.insertSession);
});

test('reserva vencida o resultado de intentos inválido impide creación', async () => {
  const f = fixture();
  f.args.reservationExpiresAt = at;
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow();
  expect(f.tx.execute.mock.calls.map(([sql]) => sql)).not.toContain(SQL.insertSession);
  f.attempts.confirm.mockResolvedValue({ confirmed: false });
  f.tx.execute.mockClear();
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow();
  expect(f.tx.execute).not.toHaveBeenCalled();
});

test('fallo de renovación fuerza rollback de confirmación y sesión en gestor simulado', async () => {
  const f = fixture();
  const original = f.tx.execute;
  const connection = { execute: jest.fn(async (...args) => args[0] === SQL.insertRenewal ? [{ affectedRows: 0 }] : original(...args)),
    beginTransaction: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue(), rollback: jest.fn().mockResolvedValue() };
  const lease = { cleanExclusiveUtc: true, connection, release: jest.fn(), destroy: jest.fn() };
  const manager = createTransactionManager({ provider: { acquire: async () => lease }, timeoutMs: 1000 });
  await expect(manager.run((tx) => f.repo.create(tx, f.args))).rejects.toThrow();
  expect(connection.rollback).toHaveBeenCalledTimes(1);
  expect(connection.commit).not.toHaveBeenCalled();
});

test('reloj, datos y errores del proveedor fallan sin revelar datos', async () => {
  const f = fixture();
  f.attempts.confirm.mockRejectedValue(new Error('dato privado'));
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow(/^Autenticación no disponible$/);
  f.args.renewalHash = Buffer.alloc(31);
  f.attempts.confirm.mockClear();
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow();
  expect(f.attempts.confirm).not.toHaveBeenCalled();
});

test('expiración durante las escrituras obliga a rollback por error', async () => {
  const f = fixture();
  let count = 0;
  const original = f.tx.execute.getMockImplementation();
  f.tx.execute.mockImplementation(async (sql, args) => sql === SQL.utcNow ?
    [[{ ahora_utc: new Date(at.getTime() + (++count === 2 ? 30000 : 0)) }]] : original(sql, args));
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow();
});

test('reserva vence esperando lock de credencial: no se crea sesión', async () => {
  const f = fixture();
  const original = f.tx.execute.getMockImplementation();
  f.tx.execute.mockImplementation(async (sql, args) => sql === SQL.utcNow ?
    [[{ ahora_utc: new Date(at.getTime() + 30000) }]] : original(sql, args));
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow();
  const executed = f.tx.execute.mock.calls.map(([sql]) => sql);
  expect(executed.indexOf(SQL.lockCredential)).toBeLessThan(executed.indexOf(SQL.utcNow));
  expect(executed).not.toContain(SQL.insertSession);
});

test('reloj MySQL inválido falla cerrado antes de insertar', async () => {
  const f = fixture();
  const original = f.tx.execute.getMockImplementation();
  f.tx.execute.mockImplementation(async (sql, args) => sql === SQL.utcNow ? [[{ ahora_utc: null }]] : original(sql, args));
  await expect(f.repo.create(f.tx, f.args)).rejects.toThrow('Autenticación no disponible');
  expect(f.tx.execute.mock.calls.map(([sql]) => sql)).not.toContain(SQL.insertSession);
});

test('política candidata admite solo cliente no verificado bajo lock', async () => {
  const f = fixture();
  f.snapshot.rol = 'cliente';
  f.user.rol = 'cliente';
  f.user.correo_verificado_en = null;
  const candidato = createVerifiedSessionTransaction({ attempts: f.attempts, permitirClienteNoVerificado: true });
  await expect(candidato.create(f.tx, f.args)).resolves.toEqual({ prepared: true });
  f.snapshot.rol = 'cajero';
  f.user.rol = 'cajero';
  await expect(candidato.create(f.tx, f.args)).rejects.toThrow();
});
