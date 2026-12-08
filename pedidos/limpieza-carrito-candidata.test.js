'use strict';

const { limpiarCarritoConfirmado } = require('./limpieza-carrito-candidata');
const { createRepository } = require('./repository');
const pedidoId = '11111111-1111-4111-8111-111111111111';
const reservaId = '22222222-2222-4222-8222-222222222222';
const reserva = { id: reservaId, estado: 'confirmada', items: [{ productoId: '1', cantidad: 2, precio: '1.50' }] };
const input = { clienteId: '9', pedidoId, reserva };

function fixture() {
  let db = { activo: pedidoId, pedido: 'pendiente_confirmacion', intento: 'confirmado', marca: null,
    items: [{ productoId: '1', cantidad: 2, precioCentavos: '150' }], carrito: [{ productoId: '1', cantidad: 2 }] };
  let falla = null, commitIncierto = false;
  const pool = { getConnection: jest.fn(async () => {
    let local;
    return {
      beginTransaction: async () => { local = structuredClone(db); },
      commit: async () => { db = local; if (commitIncierto) throw new Error('commit incierto'); },
      rollback: async () => {}, release: jest.fn(), destroy: jest.fn(),
      execute: async (sql, args) => {
        if (falla && sql.includes(falla)) throw new Error('fallo simulado');
        if (sql.startsWith('SELECT cliente_id FROM carritos')) return [[{ cliente_id: '9' }]];
        if (sql.startsWith('SELECT pedido_id pedidoId FROM rf03_compra')) return [local.activo ? [{ pedidoId: local.activo }] : []];
        if (sql.startsWith('SELECT CAST(cliente_id AS CHAR) clienteId,estado FROM pedidos')) return [[{ clienteId: '9', estado: local.pedido }]];
        if (sql.startsWith('SELECT reserva_id reservaId,estado')) return [[{ reservaId, estado: local.intento }]];
        if (sql.startsWith('SELECT CAST(cliente_id AS CHAR) clienteId,reserva_id')) return [local.marca ? [local.marca] : []];
        if (sql.includes('FROM pedido_items')) return [local.items];
        if (sql.includes('FROM carrito_items') && sql.startsWith('SELECT')) return [local.carrito];
        if (sql.startsWith('DELETE FROM carrito_items')) { const n = local.carrito.length; local.carrito = []; return [{ affectedRows: n }]; }
        if (sql.startsWith('INSERT INTO rf03_limpiezas')) { local.marca = { clienteId: args[2], reservaId: args[1] }; return [{ affectedRows: 1 }]; }
        if (sql.startsWith('DELETE FROM rf03_compra')) { local.activo = null; return [{ affectedRows: 1 }]; }
        if (sql.startsWith('INSERT INTO carritos')) return [{ affectedRows: 1 }];
        if (sql.startsWith('INSERT INTO carrito_items')) { local.carrito.push({ productoId: args[1], cantidad: args[2] }); return [{ affectedRows: 1 }]; }
        throw new Error(`SQL inesperado: ${sql}`);
      }
    };
  }) };
  return { pool, state: () => db, failAt: (s) => { falla = s; }, uncertain: (v) => { commitIncierto = v; } };
}

test('limpieza atómica y reintento no elimina un POST posterior', async () => {
  const f = fixture();
  await expect(limpiarCarritoConfirmado(f.pool, input)).resolves.toEqual({ repetido: false });
  expect(f.state()).toMatchObject({ activo: null, carrito: [], marca: { clienteId: '9', reservaId } });
  await createRepository(f.pool, { bloqueoCarrito: true }).add('9', '2', 3);
  await expect(limpiarCarritoConfirmado(f.pool, input)).resolves.toEqual({ repetido: true });
  expect(f.state().carrito).toEqual([{ productoId: '2', cantidad: 3 }]);
});

test('fallo tras borrar revierte carrito, marca y marcador; reintento completa', async () => {
  const f = fixture(); f.failAt('INSERT INTO rf03_limpiezas');
  await expect(limpiarCarritoConfirmado(f.pool, input)).rejects.toThrow('fallo simulado');
  expect(f.state()).toMatchObject({ activo: pedidoId, marca: null, carrito: [{ productoId: '1', cantidad: 2 }] });
  f.failAt(null);
  await expect(limpiarCarritoConfirmado(f.pool, input)).resolves.toEqual({ repetido: false });
});

test('commit incierto se resuelve con la marca sin volver a borrar', async () => {
  const f = fixture(); f.uncertain(true);
  await expect(limpiarCarritoConfirmado(f.pool, input)).rejects.toMatchObject({ code: 'COMMIT_UNKNOWN' });
  f.uncertain(false);
  await createRepository(f.pool, { bloqueoCarrito: true }).add('9', '2', 3);
  await expect(limpiarCarritoConfirmado(f.pool, input)).resolves.toEqual({ repetido: true });
  expect(f.state().carrito).toEqual([{ productoId: '2', cantidad: 3 }]);
});

test.each([
  ['pedido cancelado', (f) => { f.state().pedido = 'cancelado'; }, 'CONFLICTO'],
  ['reserva local incierta', (f) => { f.state().intento = 'incierto'; }, 'CONFLICTO'],
  ['marcador ausente', (f) => { f.state().activo = null; }, 'CONFLICTO'],
  ['carrito alterado', (f) => { f.state().carrito[0].cantidad = 3; }, 'CARRITO_CAMBIADO'],
  ['precio distinto', (f) => { f.state().items[0].precioCentavos = '151'; }, 'RESERVA']
])('%s conserva carrito y marcador', async (_nombre, cambiar, code) => {
  const f = fixture(); cambiar(f);
  const before = structuredClone(f.state());
  await expect(limpiarCarritoConfirmado(f.pool, input)).rejects.toMatchObject({ code });
  expect(f.state()).toEqual(before);
});

test('rechaza reserva no confirmada antes de abrir transacción', async () => {
  const f = fixture();
  await expect(limpiarCarritoConfirmado(f.pool, { ...input, reserva: { ...reserva, estado: 'reservada' } })).rejects.toMatchObject({ code: 'INVALIDO' });
  expect(f.pool.getConnection).not.toHaveBeenCalled();
});
