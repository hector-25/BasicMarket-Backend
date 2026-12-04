'use strict';

const { createTransactionalAttempts, SQL } = require('../autenticacion/repositories/attempts-transactional');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');

const time = new Date('2026-01-01T00:00:00.000Z');
const input = { correo: 'persona@example.test', ip: '192.0.2.1', solicitudId: Buffer.alloc(16, 7) };
const config = () => ({
  versions: [{ version: 2, key: Buffer.alloc(32, 2) }, { version: 1, key: Buffer.alloc(32, 1) }],
  requiredVersions: [2, 1], writeVersion: 2, now: () => new Date(time), canonicalizeIp: (ip) => ip
});
function mockTx(handler = () => undefined) {
  return { execute: jest.fn(async (sql, args) => {
    const value = handler(sql, args);
    if (value !== undefined) return [value];
    if (sql === SQL.utcNow) return [[{ ahora_utc: new Date(time) }]];
    if (sql === SQL.lock) return [[{ ambito: args[0] }]];
    if (sql === SQL.relevant) return [[]];
    if (sql === SQL.lockAttempt) return [[{ reservada_en: time, vence_en: new Date(time.getTime() + 30000) }]];
    return [{ affectedRows: 1 }];
  }) };
}
const calls = (tx, sql) => tx.execute.mock.calls.filter(([query]) => query === sql).map(([, args]) => args);

test('reserva dos ámbitos con locks ordenados para todas las versiones y parámetros', async () => {
  const tx = mockTx();
  const result = await createTransactionalAttempts(config()).reserve(tx, input);
  expect(result).toEqual({ allowed: true, expiresAt: new Date(time.getTime() + 30000) });
  expect(calls(tx, SQL.lock).map(([s, v]) => [s, v])).toEqual([
    ['correo', 1], ['correo', 2], ['ip', 1], ['ip', 2]
  ]);
  expect(calls(tx, SQL.insert).map((args) => [args[1], args[2]])).toEqual([['correo', 2], ['ip', 2]]);
  expect(calls(tx, SQL.relevant)).toHaveLength(4);
  expect(calls(tx, SQL.relevant)[0].slice(3).map((d) => d.getTime())).toEqual([
    time.getTime() - 900000, time.getTime(), time.getTime(), time.getTime()
  ]);
  expect(JSON.stringify(tx.execute.mock.calls.map(([sql]) => sql))).not.toContain(input.correo);
  expect(calls(tx, SQL.lock)[0][2]).toHaveLength(32);
  expect(calls(tx, SQL.lock)[0][2].equals(calls(tx, SQL.lock)[2][2])).toBe(false);
});

test('falla cerrado si faltan versiones, hay duplicados o clave inválida', () => {
  for (const extra of [
    { requiredVersions: [1, 2, 3] }, { requiredVersions: [1, 1] },
    { versions: [{ version: 1, key: Buffer.alloc(2) }] }, { writeVersion: 3 }
  ]) expect(() => createTransactionalAttempts({ ...config(), ...extra })).toThrow('Control de intentos no disponible');
});

test.each(['', 'ERROR@example.test', ' a@example.test'])('rechaza correo no normalizado o inválido', async (correo) => {
  const tx = mockTx();
  await expect(createTransactionalAttempts(config()).reserve(tx, { ...input, correo })).rejects.toThrow();
  expect(tx.execute).not.toHaveBeenCalled();
});

test('cuenta solicitudes distintas en todas las versiones y deniega al llegar al límite', async () => {
  const ids = Array.from({ length: 5 }, (_, i) => ({ solicitud_id: Buffer.alloc(16, i + 1) }));
  const tx = mockTx((sql, args) => sql === SQL.relevant && args[0] === 'correo' ? ids : undefined);
  await expect(createTransactionalAttempts(config()).reserve(tx, input)).resolves.toEqual({ allowed: false });
  expect(calls(tx, SQL.insert)).toHaveLength(0);
});

test('deduplica un identificador repetido entre versiones', async () => {
  const ids = Array.from({ length: 4 }, (_, i) => ({ solicitud_id: Buffer.alloc(16, i + 1) }));
  const tx = mockTx((sql, args) => sql === SQL.relevant && args[0] === 'correo' ? ids : undefined);
  await expect(createTransactionalAttempts(config()).reserve(tx, input)).resolves.toMatchObject({ allowed: true });
});

test('límite IP de 30 bloquea incluso con correo libre', async () => {
  const tx = mockTx((sql, args) => sql === SQL.relevant && args[0] === 'ip' ?
    Array.from({ length: 30 }, (_, i) => ({ solicitud_id: Buffer.alloc(16, i + 1) })) : undefined);
  await expect(createTransactionalAttempts(config()).reserve(tx, input)).resolves.toEqual({ allowed: false });
});

test('confirmación bloquea las dos filas y actualiza ambas condicionalmente', async () => {
  const tx = mockTx();
  await expect(createTransactionalAttempts(config()).confirm(tx, input, 'fallido')).resolves.toEqual({ confirmed: true });
  expect(calls(tx, SQL.lockAttempt)).toHaveLength(2);
  expect(calls(tx, SQL.finish).map((a) => [a[0], a[2]])).toEqual([['fallido', 'correo'], ['fallido', 'ip']]);
  expect(SQL.finish).toContain('confirmada_en = UTC_TIMESTAMP(6)');
  expect(SQL.relevant).toContain('confirmada_en > ? AND confirmada_en <= ?');
  expect(SQL.relevant).toContain('vence_en > ?');
});

test.each(['ausente', 'vencida', 'parcial', 'caduca durante confirmación'])('rechaza confirmación %s', async (kind) => {
  let count = 0;
  let clocks = 0;
  const cfg = config();
  const tx = mockTx((sql) => {
    if (sql === SQL.utcNow && kind === 'caduca durante confirmación') return [{ ahora_utc: new Date(time.getTime() + (++clocks >= 2 ? 30000 : 0)) }];
    if (sql === SQL.lockAttempt && kind === 'ausente') return [];
    if (sql === SQL.lockAttempt && kind === 'vencida') return [{ reservada_en: new Date(time.getTime() - 30000), vence_en: time }];
    if (sql === SQL.finish && kind === 'parcial' && ++count === 2) return { affectedRows: 0 };
    return undefined;
  });
  await expect(createTransactionalAttempts(cfg).confirm(tx, input, 'exito')).rejects.toThrow('Control de intentos no disponible');
});

test('error SQL y error de canonizador no exponen detalles', async () => {
  const tx = mockTx(() => { throw new Error('detalle privado'); });
  await expect(createTransactionalAttempts(config()).reserve(tx, input)).rejects.toThrow(/^Control de intentos no disponible$/);
  const cfg = config();
  cfg.canonicalizeIp = () => { throw new Error('detalle privado'); };
  await expect(createTransactionalAttempts(cfg).reserve(mockTx(), input)).rejects.toThrow(/^Control de intentos no disponible$/);
});

test('no permite confirmar un resultado arbitrario ni IP inválida', async () => {
  const repo = createTransactionalAttempts(config());
  const tx = mockTx();
  await expect(repo.confirm(tx, input, 'otro')).rejects.toThrow();
  await expect(repo.reserve(tx, { ...input, ip: 'desconocida' })).rejects.toThrow();
  expect(tx.execute).not.toHaveBeenCalled();
});

test('fallo de segunda inserción solicita rollback y no commit en gestor simulado', async () => {
  let inserts = 0;
  const tx = mockTx((sql) => sql === SQL.insert && ++inserts === 2 ? { affectedRows: 0 } : undefined);
  const connection = { ...tx, beginTransaction: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(), commit: jest.fn().mockResolvedValue() };
  const lease = { connection, cleanExclusiveUtc: true, release: jest.fn(), destroy: jest.fn() };
  const manager = createTransactionManager({ provider: { acquire: async () => lease }, timeoutMs: 1000 });
  await expect(manager.run((port) => createTransactionalAttempts(config()).reserve(port, input))).rejects.toThrow();
  expect(connection.rollback).toHaveBeenCalledTimes(1);
  expect(connection.commit).not.toHaveBeenCalled();
});

test('versión de escritura distinta no confirma reservas de la versión anterior', async () => {
  const cfg = { ...config(), writeVersion: 1 };
  const tx = mockTx((sql, args) => sql === SQL.lockAttempt && args[2] === 1 ? [] : undefined);
  await expect(createTransactionalAttempts(cfg).confirm(tx, input, 'exito')).rejects.toThrow();
  expect(calls(tx, SQL.finish)).toHaveLength(0);
});

test('reserva que caduca antes de terminar obliga a rechazar', async () => {
  let n = 0;
  const tx = mockTx((sql) => sql === SQL.utcNow ? [{ ahora_utc: new Date(time.getTime() + (++n >= 2 ? 30000 : 0)) }] : undefined);
  await expect(createTransactionalAttempts(config()).reserve(tx, input)).rejects.toThrow();
});

test('reloj de reserva se consulta después de todos los locks, no antes de la espera', async () => {
  const delayed = new Date(time.getTime() + 120000);
  const tx = mockTx((sql) => sql === SQL.utcNow ? [{ ahora_utc: delayed }] : undefined);
  const result = await createTransactionalAttempts(config()).reserve(tx, input);
  const statements = tx.execute.mock.calls.map(([sql]) => sql);
  expect(statements.lastIndexOf(SQL.lock)).toBeLessThan(statements.indexOf(SQL.utcNow));
  expect(result.expiresAt.getTime()).toBe(delayed.getTime() + 30000);
  expect(calls(tx, SQL.relevant)[0][4]).toEqual(delayed);
});

test('confirmación vencida mientras espera locks se rechaza antes de actualizar', async () => {
  const tx = mockTx((sql) => sql === SQL.utcNow ? [{ ahora_utc: new Date(time.getTime() + 30000) }] : undefined);
  await expect(createTransactionalAttempts(config()).confirm(tx, input, 'exito')).rejects.toThrow();
  const statements = tx.execute.mock.calls.map(([sql]) => sql);
  expect(statements.lastIndexOf(SQL.lockAttempt)).toBeLessThan(statements.indexOf(SQL.utcNow));
  expect(calls(tx, SQL.finish)).toHaveLength(0);
});

test.each([[[]], [[{}]], [[{ ahora_utc: '2026-01-01' }]], [[{ ahora_utc: new Date(NaN) }]]])(
  'rechaza reloj MySQL falso malformado %#', async (rows) => {
    const tx = mockTx((sql) => sql === SQL.utcNow ? rows : undefined);
    await expect(createTransactionalAttempts(config()).reserve(tx, input)).rejects.toThrow('Control de intentos no disponible');
    expect(calls(tx, SQL.insert)).toHaveLength(0);
  }
);
