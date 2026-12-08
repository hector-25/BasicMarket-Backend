'use strict';

const { createMysqlReservasStore } = require('./mysql-store');
const { createLimpieza } = require('./limpieza');

// Doble serializado: no representa el aislamiento ni el optimizador de MySQL.
// `presencial` simula el estado de la migración 008: 'present' (tabla y vista),
// 'legacy' (ninguna), o un estado parcial que debe fallar cerrado.
function setup(options = {}) {
  const presencial = options.presencial || 'present';
  const rows = [
    { id: 'protegida', marked: true, estado: 'reservada' },
    { id: 'normal', marked: false, estado: 'reservada' }
  ];
  let tail = Promise.resolve(); const calls = []; const events = [];
  const pool = { getConnection: async () => {
    let unlock; let before;
    return {
      beginTransaction: async () => { const previous = tail; tail = new Promise((resolve) => { unlock = resolve; }); await previous; before = rows.map((r) => ({ ...r })); },
      commit: async () => { events.push('commit'); unlock(); },
      rollback: async () => { events.push('rollback'); rows.splice(0, rows.length, ...before); unlock(); },
      release: () => {}, destroy: () => {},
      execute: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.startsWith('SELECT DATABASE()')) return [[{ db: 'basicmarket_catalogo_mvp' }]];
        if (sql.includes('information_schema.TABLES')) {
          if (presencial === 'legacy' || presencial === 'partial-view') return [[{ total: 0 }]];
          return [[{ total: 1 }]];
        }
        if (sql.includes('information_schema.VIEWS')) {
          if (presencial === 'legacy' || presencial === 'partial-table') return [[{ total: 0 }]];
          return [[{ total: 1 }]];
        }
        if (sql.startsWith('SELECT COUNT(*) total FROM reservas_stock')) {
          return [[{ total: options.presencialReservations ?? 0 }]];
        }
        if (sql.startsWith('SELECT nombre FROM vista_guardia_')) {
          if (options.missing) throw Error('vista ausente');
          return [[{ nombre: params[0] }]];
        }
        if (sql.startsWith('SELECT r.id')) {
          if (options.race) return [[{ id: 'protegida' }, { id: 'normal' }]];
          return [rows.filter((r) => r.estado === 'reservada' && !r.marked).slice(0, params[0]).map(({ id }) => ({ id }))];
        }
        if (sql.startsWith('SELECT reserva_id FROM reservas_')) {
          if (options.ambiguous) return [[{}, {}]];
          const row = rows.find((r) => r.id === params[0]);
          const marked = sql.includes('venta_presencial') ? row.marked && presencial === 'present' : row.marked;
          return [marked ? [{ reserva_id: row.id }] : []];
        }
        if (sql.startsWith('SELECT estado,metodo')) {
          const row = rows.find((r) => r.id === params[0]);
          return [[{ estado: row.estado, metodo: 'efectivo', resultado: JSON.stringify({ id: row.id, estado: row.estado }) }]];
        }
        if (sql.includes('FROM reservas_stock_items')) return [[{ productoId: '1', cantidad: 1, precio: '1.00' }]];
        if (sql.includes('END vencida')) return [[{ vencida: 1 }]];
        if (sql.includes('FROM productos')) return [[{ activo: 1, precio: '1.00' }]];
        if (sql.includes('FROM inventario')) return [[{ disponible: 0, reservado: 1 }]];
        if (sql.startsWith('UPDATE reservas_stock SET')) {
          const row = rows.find((r) => r.id === params[1]);
          if (options.trigger || row.marked) throw Error('trigger');
          row.estado = 'liberada';
        }
        return [{ affectedRows: 1 }];
      }
    };
  } };
  const proteger = async (id) => {
    const conn = await pool.getConnection(); await conn.beginTransaction();
    const row = rows.find((r) => r.id === id);
    if (row.estado === 'reservada') row.marked = true;
    await conn.commit(); conn.release();
  };
  return { rows, calls, events, proteger, limpieza: createLimpieza({ store: createMysqlReservasStore(pool) }) };
}

function withFlag(value, fn) {
  const previous = process.env.CATALOGO_VENTA_PRESENCIAL_CANDIDATA;
  process.env.CATALOGO_VENTA_PRESENCIAL_CANDIDATA = value;
  return Promise.resolve().then(fn).finally(() => {
    if (previous === undefined) delete process.env.CATALOGO_VENTA_PRESENCIAL_CANDIDATA;
    else process.env.CATALOGO_VENTA_PRESENCIAL_CANDIDATA = previous;
  });
}

test('lote mixto con límite 1 omite marcada antes del límite y libera la siguiente con flag apagado', async () => {
  const f = setup();
  await withFlag('false', async () => { expect(await f.limpieza.liberarVencidas({ limite: 1 })).toBe(1); });
  expect(f.rows.map((r) => r.estado)).toEqual(['reservada', 'liberada']);
  const query = f.calls.find((c) => c.sql.startsWith('SELECT r.id')).sql;
  expect(query).toMatch(/NOT EXISTS.*reservas_stock_guardia_cobro.*NOT EXISTS.*reservas_venta_presencial_guardia.*LIMIT \? FOR UPDATE SKIP LOCKED/);
  expect(f.calls.filter((c) => c.sql.startsWith('SELECT reserva_id')).every((c) => c.sql.endsWith('FOR UPDATE'))).toBe(true);
});

test('marcador aparecido entre filtro y relectura se omite y deja avanzar la otra', async () => {
  const f = setup({ race: true });
  expect(await f.limpieza.liberarVencidas()).toBe(1);
  expect(f.rows.map((r) => r.estado)).toEqual(['reservada', 'liberada']);
});

test('dos limpiezas concurrentes simuladas no liberan dos veces', async () => {
  const f = setup();
  expect((await Promise.all([f.limpieza.liberarVencidas(), f.limpieza.liberarVencidas()])).sort()).toEqual([0, 1]);
  expect(f.calls.filter((c) => c.sql.startsWith('UPDATE reservas_stock SET'))).toHaveLength(1);
});

test.each([true, false])('protección y limpieza compiten bajo lock simulado (protección primero=%p)', async (protectionFirst) => {
  const f = setup();
  const protect = () => f.proteger('normal');
  const clean = () => f.limpieza.liberarVencidas();
  const outcomes = await Promise.all(protectionFirst ? [protect(), clean()] : [clean(), protect()]);
  const row = f.rows[1];
  expect(row.marked && row.estado === 'liberada').toBe(false);
  expect(row.estado).toBe(protectionFirst ? 'reservada' : 'liberada');
  expect(outcomes[protectionFirst ? 1 : 0]).toBe(protectionFirst ? 0 : 1);
});

test.each([{ missing: true }, { ambiguous: true }, { trigger: true }])('incertidumbre o trigger aborta el lote %p', async (options) => {
  const f = setup(options);
  await expect(f.limpieza.liberarVencidas()).rejects.toThrow();
  expect(f.events).toEqual(['rollback']);
  expect(f.rows.every((r) => r.estado === 'reservada')).toBe(true);
});

test('esquema legacy sin migración 008 conserva la limpieza de pedidos anteriores con flag apagado', async () => {
  const f = setup({ presencial: 'legacy' });
  await withFlag('false', async () => { expect(await f.limpieza.liberarVencidas()).toBe(1); });
  expect(f.rows.map((r) => r.estado)).toEqual(['reservada', 'liberada']);
  const query = f.calls.find((c) => c.sql.startsWith('SELECT r.id')).sql;
  expect(query).not.toMatch(/reservas_venta_presencial_guardia/);
  expect(f.calls.every((c) => !c.sql.includes('reservas_venta_presencial_guardia WHERE reserva_id'))).toBe(true);
});

test('esquema legacy con alguna reserva presencial previa falla cerrado sin escribir', async () => {
  const f = setup({ presencial: 'legacy', presencialReservations: 1 });
  await expect(f.limpieza.liberarVencidas()).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(f.events).toEqual(['rollback']);
  expect(f.rows.every((r) => r.estado === 'reservada')).toBe(true);
  expect(f.calls.some(({ sql }) => /^(UPDATE|INSERT|DELETE)/.test(sql))).toBe(false);
});

test.each(['partial-table', 'partial-view'])('migración 008 parcial (%s) falla cerrado sin escribir', async (presencial) => {
  const f = setup({ presencial });
  await expect(f.limpieza.liberarVencidas()).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  expect(f.events).toEqual(['rollback']);
  expect(f.calls.some(({ sql }) => /^(UPDATE|INSERT|DELETE)/.test(sql))).toBe(false);
});

test('con migración 008 aplicada ninguna vía legacy evita la guardia presencial', async () => {
  const f = setup();
  await withFlag('false', async () => { expect(await f.limpieza.liberarVencidas()).toBe(1); });
  const query = f.calls.find((c) => c.sql.startsWith('SELECT r.id')).sql;
  expect(query).toMatch(/reservas_venta_presencial_guardia/);
  expect(f.calls.some((c) => c.sql.includes('reservas_venta_presencial_guardia WHERE reserva_id=? FOR UPDATE'))).toBe(true);
});
