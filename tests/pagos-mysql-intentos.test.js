'use strict';
const { createIntentStore } = require('../pagos/adaptadores/mysql-intentos');
const id = '11111111-1111-4111-8111-111111111111';
const clave = '22222222-2222-4222-8222-222222222222';
const input = { clave, pedidoId: id, actorId: '3', metodo: 'efectivo', importeCentavos: 150, motivo: 'preparación' };
function setup() {
  const conn = { beginTransaction: jest.fn().mockResolvedValue(), execute: jest.fn().mockResolvedValue([{}]), commit: jest.fn().mockResolvedValue(), rollback: jest.fn().mockResolvedValue(), release: jest.fn(), destroy: jest.fn() };
  const pool = { getConnection: jest.fn().mockResolvedValue(conn) };
  return { conn, pool, store: createIntentStore({ pool, newId: () => id }) };
}
test('inserta intento y auditoría en una transacción', async () => {
  const { conn, store } = setup();
  await expect(store.preparar(input)).resolves.toEqual({ id, estado: 'preparado', repetido: false });
  expect(conn.execute).toHaveBeenCalledTimes(2);
  expect(conn.execute.mock.calls[1][0]).toContain('auditoria_pago');
  expect(conn.commit).toHaveBeenCalledTimes(1);
  expect(conn.release).toHaveBeenCalledTimes(1);
});
test.each([0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1, '150', NaN])('rechaza importe inválido %s', async (importeCentavos) => {
  const { pool, store } = setup();
  await expect(store.preparar({ ...input, importeCentavos })).rejects.toMatchObject({ code: 'INVALIDO' });
  expect(pool.getConnection).not.toHaveBeenCalled();
});
test.each([{ clave: 'mal' }, { metodo: 'otro' }, { motivo: '  ' }, { actorId: null }])('rechaza datos inválidos %o', async (invalid) => {
  await expect(setup().store.preparar({ ...input, ...invalid })).rejects.toMatchObject({ code: 'INVALIDO' });
});
test.each([false, true])('colisión: repetición o conflicto (%s)', async (conflict) => {
  const { conn, store } = setup();
  conn.execute.mockRejectedValueOnce(Object.assign(new Error(), { code: 'ER_DUP_ENTRY' })).mockResolvedValueOnce([[{ id, pedido_id: id, actor_id: '3', metodo: 'efectivo', importe_centavos: conflict ? '151' : '150', estado: 'preparado' }]]);
  if (conflict) await expect(store.preparar(input)).rejects.toMatchObject({ code: 'CONFLICTO' });
  else await expect(store.preparar(input)).resolves.toEqual({ id, estado: 'preparado', repetido: true });
  expect(conn.rollback).toHaveBeenCalledTimes(1);
  expect(conn.commit).not.toHaveBeenCalled();
});
test('fallo de auditoría revierte el intento', async () => {
  const { conn, store } = setup();
  conn.execute.mockResolvedValueOnce([{}]).mockRejectedValueOnce(new Error('fallo'));
  await expect(store.preparar(input)).rejects.toThrow('fallo');
  expect(conn.rollback).toHaveBeenCalledTimes(1);
  expect(conn.commit).not.toHaveBeenCalled();
});
test('commit incierto destruye conexión sin afirmar éxito', async () => {
  const { conn, store } = setup();
  conn.commit.mockRejectedValueOnce(new Error('red'));
  await expect(store.preparar(input)).rejects.toMatchObject({ code: 'COMMIT_INCIERTO' });
  expect(conn.destroy).toHaveBeenCalledTimes(1);
  expect(conn.release).not.toHaveBeenCalled();
  expect(conn.rollback).not.toHaveBeenCalled();
});
test('rollback fallido descarta conexión', async () => {
  const { conn, store } = setup();
  conn.execute.mockRejectedValueOnce(new Error('fallo'));
  conn.rollback.mockRejectedValueOnce(new Error('red'));
  await expect(store.preparar(input)).rejects.toThrow('fallo');
  expect(conn.destroy).toHaveBeenCalledTimes(1);
});

test.each(['0', '03', '-1', '18446744073709551616', 3, id])('rechaza actor no canónico o fuera de uint64: %s', async (actorId) => {
  const { pool, store } = setup();
  await expect(store.preparar({ ...input, actorId })).rejects.toMatchObject({ code: 'INVALIDO' });
  await expect(store.abandonar({ id, actorId, motivo: 'prueba' })).rejects.toMatchObject({ code: 'INVALIDO' });
  expect(pool.getConnection).not.toHaveBeenCalled();
});

test('acepta actor uint64 máximo sin conversión numérica', async () => {
  const { conn, store } = setup();
  await store.preparar({ ...input, actorId: '18446744073709551615' });
  expect(conn.execute.mock.calls[0][1][3]).toBe('18446744073709551615');
});

test('clave distinta para pedido existente produce conflicto, no otro intento', async () => {
  const { conn, store } = setup();
  conn.execute.mockRejectedValueOnce(Object.assign(new Error(), { code: 'ER_DUP_ENTRY' })).mockResolvedValueOnce([[]]);
  await expect(store.preparar(input)).rejects.toMatchObject({ code: 'CONFLICTO' });
  expect(conn.rollback).toHaveBeenCalledTimes(1);
  expect(conn.commit).not.toHaveBeenCalled();
});

test('dos peticiones competidoras con claves distintas: una confirma y otra falla', async () => {
  let releaseCommit;
  const committed = new Promise((resolve) => { releaseCommit = resolve; });
  const winner = setup().conn;
  const loser = setup().conn;
  winner.commit.mockImplementation(async () => { releaseCommit(); });
  loser.execute.mockImplementationOnce(async () => {
    await committed;
    throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
  }).mockResolvedValueOnce([[]]);
  const pool = { getConnection: jest.fn().mockResolvedValueOnce(winner).mockResolvedValueOnce(loser) };
  const store = createIntentStore({ pool, newId: () => id });
  const other = '33333333-3333-4333-8333-333333333333';
  const results = await Promise.allSettled([store.preparar(input), store.preparar({ ...input, clave: other })]);
  expect(results[0].value).toMatchObject({ repetido: false });
  expect(results[1].reason).toMatchObject({ code: 'CONFLICTO' });
  expect(winner.commit).toHaveBeenCalledTimes(1);
  expect(loser.rollback).toHaveBeenCalledTimes(1);
  expect(loser.commit).not.toHaveBeenCalled();
});

test('abandona bajo lock y registra auditoría antes de commit', async () => {
  const { conn, store } = setup();
  conn.execute.mockResolvedValueOnce([[{ id, actor_id: '3', estado: 'preparado' }]])
    .mockResolvedValueOnce([{ affectedRows: 1 }]).mockResolvedValueOnce([{}]);
  await expect(store.abandonar({ id, actorId: '3', motivo: ' solicitud ' })).resolves.toEqual({ id, estado: 'abandonado', repetido: false });
  expect(conn.execute.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(conn.execute.mock.calls[1][0]).toContain('AND estado = ?');
  expect(conn.execute.mock.calls[2][1]).toEqual([id, '3', 'abandonar', 'solicitud']);
  expect(conn.commit).toHaveBeenCalledTimes(1);
});

test('repetir abandono es idempotente sin auditoría duplicada', async () => {
  const { conn, store } = setup();
  conn.execute.mockResolvedValueOnce([[{ id, actor_id: '3', estado: 'abandonado' }]]);
  await expect(store.abandonar({ id, actorId: '3', motivo: 'solicitud' })).resolves.toEqual({ id, estado: 'abandonado', repetido: true });
  expect(conn.execute).toHaveBeenCalledTimes(1);
  expect(conn.rollback).toHaveBeenCalledTimes(1);
});

test.each([
  [[], 'NO_EXISTE'],
  [[{ id, actor_id: '4', estado: 'preparado' }], 'DENEGADO'],
  [[{ id, actor_id: '3', estado: 'desconocido' }], 'TRANSICION'],
])('abandono falla cerrado con fila %o', async (rows, code) => {
  const { conn, store } = setup();
  conn.execute.mockResolvedValueOnce([rows]);
  await expect(store.abandonar({ id, actorId: '3', motivo: 'solicitud' })).rejects.toMatchObject({ code });
  expect(conn.rollback).toHaveBeenCalledTimes(1);
  expect(conn.commit).not.toHaveBeenCalled();
});

test('fallo al auditar abandono revierte transición', async () => {
  const { conn, store } = setup();
  conn.execute.mockResolvedValueOnce([[{ id, actor_id: '3', estado: 'preparado' }]])
    .mockResolvedValueOnce([{ affectedRows: 1 }]).mockRejectedValueOnce(new Error('auditoría'));
  await expect(store.abandonar({ id, actorId: '3', motivo: 'solicitud' })).rejects.toThrow('auditoría');
  expect(conn.rollback).toHaveBeenCalledTimes(1);
  expect(conn.commit).not.toHaveBeenCalled();
});

test('commit incierto al abandonar descarta conexión', async () => {
  const { conn, store } = setup();
  conn.execute.mockResolvedValueOnce([[{ id, actor_id: '3', estado: 'preparado' }]]).mockResolvedValueOnce([{ affectedRows: 1 }]);
  conn.commit.mockRejectedValueOnce(new Error('red'));
  await expect(store.abandonar({ id, actorId: '3', motivo: 'solicitud' })).rejects.toMatchObject({ code: 'COMMIT_INCIERTO' });
  expect(conn.destroy).toHaveBeenCalledTimes(1);
  expect(conn.rollback).not.toHaveBeenCalled();
});

test('abandonos competidores serializados producen una sola auditoría', async () => {
  let releaseCommit;
  const committed = new Promise((resolve) => { releaseCommit = resolve; });
  const first = setup().conn;
  const second = setup().conn;
  first.execute.mockResolvedValueOnce([[{ id, actor_id: '3', estado: 'preparado' }]]).mockResolvedValueOnce([{ affectedRows: 1 }]);
  first.commit.mockImplementation(async () => { releaseCommit(); });
  second.execute.mockImplementationOnce(async () => {
    await committed;
    return [[{ id, actor_id: '3', estado: 'abandonado' }]];
  });
  const pool = { getConnection: jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second) };
  const store = createIntentStore({ pool });
  const args = { id, actorId: '3', motivo: 'solicitud' };
  const results = await Promise.all([store.abandonar(args), store.abandonar(args)]);
  expect(results.map((r) => r.repetido)).toEqual([false, true]);
  expect(first.execute).toHaveBeenCalledTimes(3);
  expect(second.execute).toHaveBeenCalledTimes(1);
  expect(second.rollback).toHaveBeenCalledTimes(1);
});

test('el esquema conserva exclusión salvo abandono local y actor uint64', () => {
  const fs = require('fs');
  const path = require('path');
  const sql = fs.readFileSync(path.join(__dirname, '../pagos/sql/001-candidato.sql'), 'utf8');
  expect(sql).toMatch(/CASE WHEN estado = 'abandonado' THEN NULL ELSE pedido_id END/);
  expect(sql).toMatch(/UNIQUE KEY uq_intento_pedido_activo \(pedido_exclusivo\)/);
  expect(sql.match(/actor_id BIGINT UNSIGNED NOT NULL/g)).toHaveLength(2);
});

test('una clave histórica abandonada conserva su respuesta idempotente', async () => {
  const { conn, store } = setup();
  conn.execute.mockRejectedValueOnce(Object.assign(new Error(), { code: 'ER_DUP_ENTRY' }))
    .mockResolvedValueOnce([[{ id, pedido_id: id, actor_id: '3', metodo: 'efectivo', importe_centavos: '150', estado: 'abandonado' }]]);
  await expect(store.preparar(input)).resolves.toEqual({ id, estado: 'abandonado', repetido: true });
  expect(conn.commit).not.toHaveBeenCalled();
});
