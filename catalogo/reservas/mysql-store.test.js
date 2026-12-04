'use strict';

const { createReservas } = require('./index');
const { createMysqlReservasStore } = require('./mysql-store');

function driver(options = {}) {
  const calls = []; const events = [];
  const conn = {
    beginTransaction: async () => { events.push('begin'); if (options.begin) throw Error('begin'); },
    commit: async () => { events.push('commit'); if (options.commit) throw Error('commit'); },
    rollback: async () => { events.push('rollback'); if (options.rollback) throw Error('rollback'); },
    release: () => events.push('release'), destroy: () => events.push('destroy'),
    execute: async (sql, params) => {
      calls.push({ sql, params });
      if (options.execute) return [await options.execute(sql, params)];
      if (sql.includes('FROM productos')) return [[{ activo: 1, precio: '2.50' }]];
      if (sql.includes('FROM inventario')) return [[{ disponible: 2, reservado: 0 }]];
      return [{ affectedRows: 1 }];
    }
  };
  return { calls, events, pool: { getConnection: async () => conn } };
}
const input = { id: 'reserva-α', actorId: '11', motivo: 'pedido', metodo: 'tarjeta', items: [{ productoId: '2', cantidad: 1 }, { productoId: '1', cantidad: 1 }] };

test('SQL parametrizado, locks ordenados, precio servidor y auditoría correlacionada', async () => {
  const d = driver(); const service = createReservas(createMysqlReservasStore(d.pool));
  const result = await service.crear(input);
  expect(result.items.map((i) => i.precio)).toEqual(['2.50', '2.50']);
  expect(d.calls.filter((c) => c.sql.includes('FROM productos')).map((c) => c.params[0])).toEqual(['1', '2']);
  expect(d.calls.filter((c) => c.sql.includes('FOR UPDATE'))).toHaveLength(4);
  expect(d.calls.every((c) => !c.sql.includes(input.id) && Array.isArray(c.params))).toBe(true);
  const insert = d.calls.find((c) => c.sql.includes('INSERT INTO reservas_stock ('));
  expect(insert.sql).toContain('UTC_TIMESTAMP(6)'); expect(insert.params).toContain(15);
  const audit = d.calls.filter((c) => c.sql.includes('INSERT INTO auditoria'));
  expect(audit).toHaveLength(2);
  expect(audit[0].params[3]).toBe('1');
  expect(JSON.parse(audit[0].params[4]).reservaId).toBe(input.id);
  expect(d.events).toEqual(['begin', 'commit', 'release']);
});

test('error en escritura y rollback fallido destruyen conexión sin éxito', async () => {
  const d = driver({ rollback: true, execute: async (sql) => {
    if (sql.includes('INSERT INTO reservas_stock_historial')) throw Error('fallo');
    if (sql.includes('FROM productos')) return [{ activo: 1, precio: '2.50' }];
    if (sql.includes('FROM inventario')) return [{ disponible: 2, reservado: 0 }];
    return { affectedRows: 1 };
  } });
  await expect(createReservas(createMysqlReservasStore(d.pool)).crear(input)).rejects.toThrow('fallo');
  expect(d.events).toEqual(['begin', 'rollback', 'destroy']);
});

test('commit incierto destruye conexión y nunca afirma rollback', async () => {
  const d = driver({ commit: true });
  await expect(createReservas(createMysqlReservasStore(d.pool)).crear(input)).rejects.toMatchObject({ code: 'COMMIT_INCIERTO' });
  expect(d.events).toEqual(['begin', 'commit', 'destroy']);
});

test('begin fallido destruye conexión; claim sin finalizar no puede confirmarse', async () => {
  const d = driver({ begin: true });
  await expect(createMysqlReservasStore(d.pool).transaction(async () => {})).rejects.toThrow();
  expect(d.events).toEqual(['begin', 'destroy']);
  const e = driver();
  await expect(createMysqlReservasStore(e.pool).transaction((tx) => tx.claim('a', 'a'.repeat(64)))).rejects.toMatchObject({ code: 'INTEGRIDAD' });
  expect(e.events).toEqual(['begin', 'rollback', 'release']);
});

test('duplicado usa bloqueo y retorna resultado persistido; contenido distinto falla', async () => {
  let hash; let result;
  const d = driver({ execute: async (sql, params) => {
    if (sql.startsWith('INSERT INTO reservas_stock_claims')) { const e = Error('duplicado'); e.code = 'ER_DUP_ENTRY'; throw e; }
    if (sql.includes('FROM reservas_stock_claims')) return [{ hash, resultado: JSON.stringify(result) }];
    if (sql.includes('FROM reservas_stock WHERE')) return [{ estado: result.estado, metodo: 'tarjeta', resultado: JSON.stringify(result) }];
    if (sql.includes('FROM reservas_stock_items')) return [{ productoId: '1', cantidad: 1, precio: '2.50' }];
    throw Error('no debe escribir');
  } });
  const { createHash } = require('node:crypto');
  const canonical = { ...input, items: [...input.items].reverse() };
  hash = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  result = { id: input.id, estado: 'reservada' };
  const service = createReservas(createMysqlReservasStore(d.pool));
  expect(await service.crear(input)).toEqual(result);
  hash = '0'.repeat(64);
  await expect(service.crear(input)).rejects.toMatchObject({ code: 'CONFLICTO' });
  expect(d.calls.filter((c) => c.sql.includes('FROM reservas_stock_claims')).every((c) => c.sql.includes('FOR UPDATE'))).toBe(true);
  expect(d.calls.find((c) => c.sql.includes('FROM reservas_stock WHERE')).sql).toContain('FOR UPDATE');
});

test.each([[0, false], [1, true], ['0', false], ['1', true]])('isExpired acepta %p inequívoco', async (value, expected) => {
  const d = driver({ execute: async () => [{ vencida: value }] });
  await expect(createMysqlReservasStore(d.pool).transaction((tx) => tx.isExpired({ id: 'a' }))).resolves.toBe(expected);
});

test.each([2, '2', null, true, false, '', ' 0', '01', {}, undefined])('isExpired rechaza %p', async (value) => {
  const d = driver({ execute: async () => [{ vencida: value }] });
  await expect(createMysqlReservasStore(d.pool).transaction((tx) => tx.isExpired({ id: 'a' }))).rejects.toMatchObject({ code: 'INTEGRIDAD' });
});

test.each(['liberada', 'consumida'])('reintento consulta bajo lock reserva %s, no resultado original del claim', async (estado) => {
  const { createHash } = require('node:crypto');
  const canonical = { ...input, items: [...input.items].reverse() };
  const hash = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  const d = driver({ execute: async (sql) => {
    if (sql.startsWith('INSERT INTO reservas_stock_claims')) { const e = Error('duplicado'); e.code = 'ER_DUP_ENTRY'; throw e; }
    if (sql.includes('FROM reservas_stock_claims')) return [{ hash, resultado: JSON.stringify({ id: input.id, estado: 'reservada' }) }];
    if (sql.includes('FROM reservas_stock WHERE')) return [{ estado, metodo: 'tarjeta', resultado: JSON.stringify({ id: input.id, estado }) }];
    if (sql.includes('FROM reservas_stock_items')) return [{ productoId: '1', cantidad: 1, precio: '2.50' }];
    throw Error('escritura inesperada');
  } });
  expect((await createReservas(createMysqlReservasStore(d.pool)).crear(input)).estado).toBe(estado);
  expect(d.calls.find((c) => c.sql.includes('FROM reservas_stock WHERE')).sql).toContain('FOR UPDATE');
});

test('fallo de filas afectadas provoca rollback', async () => {
  const d = driver({ execute: async () => ({ affectedRows: 0 }) });
  await expect(createReservas(createMysqlReservasStore(d.pool)).crear(input)).rejects.toMatchObject({ code: 'INTEGRIDAD' });
  expect(d.events).toEqual(['begin', 'rollback', 'release']);
});

test('vencimiento inconsistente falla cerrado y consulta usa reloj de base', async () => {
  const d = driver({ execute: async (sql) => {
    if (sql.includes('END vencida')) return [{ vencida: 2 }];
    throw Error('inesperado');
  } });
  await expect(createMysqlReservasStore(d.pool).transaction((tx) => tx.isExpired({ id: 'a' }))).rejects.toMatchObject({ code: 'INTEGRIDAD' });
  expect(d.calls[0].sql).toContain('UTC_TIMESTAMP(6)');
  expect(d.events).toEqual(['begin', 'rollback', 'release']);
});

test('competencia simulada serializada por driver concede solo última unidad', async () => {
  let tail = Promise.resolve(); let available = 1; let reserved = 0;
  const pool = { getConnection: async () => {
    let unlock; let original;
    return {
      beginTransaction: async () => {
        const previous = tail; tail = new Promise((resolve) => { unlock = resolve; });
        await previous; original = [available, reserved];
      },
      commit: async () => unlock(),
      rollback: async () => { [available, reserved] = original; unlock(); },
      release: () => {}, destroy: () => {},
      execute: async (sql, params) => {
        if (sql.includes('FROM productos')) return [[{ activo: 1, precio: '2.50' }]];
        if (sql.includes('FROM inventario')) return [[{ disponible: available, reservado: reserved }]];
        if (sql.startsWith('UPDATE inventario')) [available, reserved] = params;
        return [{ affectedRows: 1 }];
      }
    };
  } };
  const service = createReservas(createMysqlReservasStore(pool));
  const base = { ...input, items: [{ productoId: '1', cantidad: 1 }] };
  const outcomes = await Promise.allSettled([service.crear({ ...base, id: 'a' }), service.crear({ ...base, id: 'b' })]);
  expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
  expect(outcomes.find((o) => o.status === 'rejected').reason.code).toBe('STOCK_O_PRODUCTO');
  expect([available, reserved]).toEqual([0, 1]);
});
