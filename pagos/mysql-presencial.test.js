'use strict';
const { createPresencialStore } = require('./adaptadores/mysql-presencial');
const fs = require('node:fs');
const path = require('node:path');
const v = { clave: 'a', ventaId: 'b', cajaId: 'c', cajeroId: '7', reservaId: 'a', importeCentavos: '500' };
test('la propuesta de permisos separa lectura de pago y escritura de auditoría', () => {
  const sql = fs.readFileSync(path.join(__dirname, 'sql/005-presencial-candidato.sql'), 'utf8');
  expect(sql).toContain('-- SELECT, INSERT ON basicmarket_pagos_mvp.pago_presencial');
  expect(sql).toContain('-- INSERT ON basicmarket_pagos_mvp.auditoria_pago_presencial');
  expect(sql).not.toMatch(/^\s*GRANT\s/im);
});
function setup() {
  const conn = { query: jest.fn(), beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql) => sql.startsWith('SELECT') ? [[{ ...v, id: 'p', estado: 'pagado' }]] : [{ affectedRows: 1 }]) };
  return { conn, store: createPresencialStore({ pool: { getConnection: async () => conn } }) };
}
test('inserta pago y auditoría en una transacción', async () => {
  const f = setup(); await expect(f.store.registrar(v)).resolves.toMatchObject({ estado: 'pagado' });
  expect(f.conn.execute.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining([expect.stringContaining('INSERT INTO pago_presencial'), expect.stringContaining('INSERT INTO auditoria_pago_presencial')]));
  expect(f.conn.commit).toHaveBeenCalledTimes(1); expect(f.conn.release).toHaveBeenCalledTimes(1);
  expect(f.conn.query).toHaveBeenCalledWith('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  expect(f.conn.execute.mock.calls.find(([sql]) => sql.startsWith('SELECT'))[0]).not.toMatch(/FOR UPDATE|LOCK IN SHARE MODE/);
});
test('reintento idéntico no inserta una segunda auditoría', async () => {
  const f = setup();
  f.conn.execute.mockImplementation(async (sql) => {
    if (sql.startsWith('INSERT INTO pago_presencial')) throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
    return [[{ ...v, id: 'p', estado: 'pagado' }]];
  });
  await expect(f.store.registrar(v)).resolves.toMatchObject({ estado: 'pagado' });
  expect(f.conn.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO auditoria'))).toBe(false);
});
test('error de auditoría revierte incluso si indica duplicado', async () => {
  const f = setup();
  f.conn.execute.mockImplementation(async (sql) => {
    if (sql.startsWith('INSERT INTO auditoria')) throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
    return [{ affectedRows: 1 }];
  });
  await expect(f.store.registrar(v)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  expect(f.conn.rollback).toHaveBeenCalled(); expect(f.conn.commit).not.toHaveBeenCalled();
});
test('aislamiento no configurable falla cerrado antes de insertar', async () => {
  const f = setup(); f.conn.query.mockRejectedValue(new Error('no disponible'));
  await expect(f.store.registrar(v)).rejects.toThrow();
  expect(f.conn.execute).not.toHaveBeenCalled(); expect(f.conn.destroy).toHaveBeenCalled();
});
test('commit incierto destruye conexión y no afirma éxito', async () => {
  const f = setup(); f.conn.commit.mockRejectedValue(new Error('timeout'));
  await expect(f.store.registrar(v)).rejects.toMatchObject({ code: 'COMMIT_INCIERTO' });
  expect(f.conn.destroy).toHaveBeenCalled();
});
test('clave repetida con caja distinta revierte como conflicto', async () => {
  const f = setup();
  f.conn.execute.mockImplementation(async (sql) => {
    if (sql.startsWith('INSERT INTO pago_presencial')) throw Object.assign(new Error(), { code: 'ER_DUP_ENTRY' });
    return [[{ ...v, cajaId: 'otra', estado: 'pagado' }]];
  });
  await expect(f.store.registrar(v)).rejects.toMatchObject({ code: 'CONFLICTO' });
  expect(f.conn.rollback).toHaveBeenCalled(); expect(f.conn.commit).not.toHaveBeenCalled();
});
