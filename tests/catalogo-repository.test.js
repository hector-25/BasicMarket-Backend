'use strict';
const { createRepository } = require('../catalogo/repository');

// Simulación deliberada del bloqueo; no prueba el aislamiento de MySQL real.
function fakePool({ auditFails = false } = {}) {
  const state = { stock: 1, movements: [], audits: [], statements: [] };
  let tail = Promise.resolve();
  return { state, pool: { async getConnection() {
    let releaseLock = () => {}; let snapshot;
    return {
      async beginTransaction() {},
      async execute(sql, params) {
        state.statements.push(sql);
        if (sql.startsWith('SELECT disponible')) {
          const prior = tail;
          tail = new Promise((resolve) => { releaseLock = resolve; });
          await prior;
          snapshot = { stock: state.stock, movements: state.movements.length, audits: state.audits.length };
          return [[{ disponible: state.stock }]];
        }
        if (sql.startsWith('UPDATE inventario')) { state.stock = params[0]; return [{}]; }
        if (sql.startsWith('INSERT INTO movimientos')) { state.movements.push(params); return [{}]; }
        if (sql.startsWith('INSERT INTO auditoria')) { if (auditFails) throw new Error('fallo'); state.audits.push(params); return [{}]; }
        if (sql.includes('FROM productos p JOIN')) return [[{ id: '1', activo: 1, precio: '1.00', stockDisponible: state.stock }]];
        throw new Error('SQL no esperado');
      },
      async commit() { releaseLock(); },
      async rollback() {
        if (snapshot) { state.stock = snapshot.stock; state.movements.length = snapshot.movements; state.audits.length = snapshot.audits; }
        releaseLock();
      },
      release() {}
    };
  } } };
}
test('dos salidas de última unidad: bloqueo simulado permite una sola', async () => {
  const { pool, state } = fakePool();
  const repo = createRepository(pool);
  const data = { tipo: 'salida', cantidad: 1, motivo: 'Venta' };
  const results = await Promise.allSettled([repo.move('1', data, { id: '7' }), repo.move('1', data, { id: '8' })]);
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(results.find((r) => r.status === 'rejected').reason.code).toBe('STOCK');
  expect(state.stock).toBe(0);
  expect(state.movements).toHaveLength(1);
  expect(state.audits).toHaveLength(1);
  expect(state.statements.some((s) => s.includes('FOR UPDATE'))).toBe(true);
});
test('un fallo de auditoría revierte stock y movimiento en la misma transacción', async () => {
  const { pool, state } = fakePool({ auditFails: true });
  await expect(createRepository(pool).move('1', { tipo: 'salida', cantidad: 1, motivo: 'Venta' }, { id: '7' })).rejects.toThrow();
  expect(state.stock).toBe(1);
  expect(state.movements).toHaveLength(0);
});
test('fallo de commit no devuelve la conexión incierta al pool', async () => {
  const connection = {
    beginTransaction: jest.fn(),
    execute: jest.fn(async (sql) => {
      if (sql.startsWith('SELECT disponible')) return [[{ disponible: 1 }]];
      if (sql.includes('FROM productos p JOIN')) return [[{ id: '1', activo: 1, precio: '1.00' }]];
      return [{}];
    }),
    commit: jest.fn(async () => { throw new Error('resultado desconocido'); }),
    rollback: jest.fn(), release: jest.fn(), destroy: jest.fn()
  };
  const repo = createRepository({ getConnection: async () => connection });
  await expect(repo.move('1', { tipo: 'salida', cantidad: 1, motivo: 'Venta' }, { id: '7' })).rejects.toThrow();
  expect(connection.destroy).toHaveBeenCalledTimes(1);
  expect(connection.release).not.toHaveBeenCalled();
  expect(connection.rollback).not.toHaveBeenCalled();
});
test('fallo de BEGIN destruye la conexión sin ejecutar operaciones ni devolverla al pool', async () => {
  const connection = {
    beginTransaction: jest.fn().mockRejectedValue(new Error('BEGIN incierto')),
    execute: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn()
  };
  const repo = createRepository({ getConnection: async () => connection });
  await expect(repo.move('1', { tipo: 'salida', cantidad: 1, motivo: 'Venta' }, { id: '7' })).rejects.toThrow('BEGIN incierto');
  expect(connection.destroy).toHaveBeenCalledTimes(1);
  expect(connection.release).not.toHaveBeenCalled();
  expect(connection.rollback).not.toHaveBeenCalled();
  expect(connection.execute).not.toHaveBeenCalled();
  expect(connection.commit).not.toHaveBeenCalled();
});
test('fallo de rollback descarta la conexión y conserva el error original', async () => {
  const connection = {
    beginTransaction: jest.fn(), execute: jest.fn().mockRejectedValue(new Error('error original')),
    commit: jest.fn(), rollback: jest.fn().mockRejectedValue(new Error('rollback incierto')),
    release: jest.fn(), destroy: jest.fn()
  };
  const repo = createRepository({ getConnection: async () => connection });
  await expect(repo.move('1', { tipo: 'salida', cantidad: 1, motivo: 'Venta' }, { id: '7' })).rejects.toThrow('error original');
  expect(connection.rollback).toHaveBeenCalledTimes(1);
  expect(connection.destroy).toHaveBeenCalledTimes(1);
  expect(connection.release).not.toHaveBeenCalled();
  expect(connection.commit).not.toHaveBeenCalled();
});
test('búsqueda se envía como parámetro y nunca se concatena al SQL', async () => {
  const execute = jest.fn(async () => [[]]);
  await createRepository({ execute }).products({ q: "x' OR 1=1 --", category: '1' });
  expect(execute.mock.calls[0][0]).not.toContain("x' OR");
  expect(execute.mock.calls[0][1]).toEqual(["%x' OR 1=1 --%", "%x' OR 1=1 --%", '1']);
});
