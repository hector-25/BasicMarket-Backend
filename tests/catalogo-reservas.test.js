'use strict';

const { createReservas } = require('../catalogo/reservas');

// Modelo serializado: prueba el contrato del servicio, no los locks de MySQL.
function fakeStore(initial) {
  let state = { products: initial, claims: {}, reservations: {}, movements: [] };
  let queue = Promise.resolve();
  const store = {
    get: async (id) => state.reservations[id] || null,
    transaction(work) {
      const run = async () => {
        const draft = structuredClone(state);
        const tx = {
          claim: async (id) => draft.claims[id] || null,
          lockProduct: async (id) => draft.products[id] && { ...draft.products[id] },
          createReservation: async (data, hash, minutes, items) => {
            const result = { id: data.id, estado: 'reservada', minutes, items };
            draft.reservations[data.id] = { ...data, estado: 'reservada', result, items };
            return result;
          },
          changeInventory: async (data, item, action) => {
            if (store.failOn === item.productoId) throw new Error('fallo simulado');
            const row = draft.products[item.productoId];
            if (action === 'reservar') { row.disponible -= item.cantidad; row.reservado += item.cantidad; }
            if (action === 'liberar') { row.disponible += item.cantidad; row.reservado -= item.cantidad; }
            if (action === 'consumir') row.reservado -= item.cantidad;
            draft.movements.push({ id: data.id, action, productoId: item.productoId });
          },
          finishClaim: async (id, hash, result) => { draft.claims[id] = { hash, result }; },
          lockReservation: async (id) => draft.reservations[id],
          isExpired: async (r) => Boolean(r.expired),
          transition: async (r, action) => {
            r.estado = { confirmar: 'confirmada', liberar: 'liberada', consumir: 'consumida' }[action];
            r.result = { ...r.result, estado: r.estado };
            return r.result;
          }
        };
        const result = await work(tx);
        state = draft;
        return result;
      };
      const result = queue.then(run);
      queue = result.catch(() => {});
      return result;
    },
    snapshot: () => structuredClone(state)
  };
  return store;
}
const product = (n) => ({ activo: true, disponible: n, reservado: 0, precio: '1.25' });
const order = (id, items = [{ productoId: '1', cantidad: 1 }]) => ({ id, actorId: '7', motivo: 'pedido', metodo: 'tarjeta', items });

test('concurrencia simulada: solo una reserva obtiene la última unidad', async () => {
  const store = fakeStore({ 1: product(1) }); const service = createReservas(store);
  const results = await Promise.allSettled([service.crear(order('a')), service.crear(order('b'))]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(store.snapshot().products['1']).toMatchObject({ disponible: 0, reservado: 1 });
});

test('reintento idempotente, conflicto y liberación repetida sin movimiento extra', async () => {
  const store = fakeStore({ 1: product(3) }); const service = createReservas(store);
  const first = await service.crear(order('a'));
  expect(await service.crear(order('a'))).toEqual(first);
  await expect(service.crear(order('a', [{ productoId: '1', cantidad: 2 }]))).rejects.toMatchObject({ code: 'CONFLICTO' });
  await service.liberar('a', '7', 'cancelado');
  await service.liberar('a', '7', 'cancelado');
  expect((await service.crear(order('a'))).estado).toBe('liberada');
  expect(store.snapshot().movements).toHaveLength(2);
  expect(store.snapshot().products['1']).toMatchObject({ disponible: 3, reservado: 0 });
});

test('crear, consumir y repetir devuelve el estado actual sin duplicar movimientos', async () => {
  const store = fakeStore({ 1: product(3) }); const service = createReservas(store);
  await service.crear(order('a'));
  await service.consumir('a', '7', 'cumplido');
  expect((await service.crear(order('a'))).estado).toBe('consumida');
  expect(store.snapshot().movements).toHaveLength(2);
  expect(store.snapshot().products['1']).toMatchObject({ disponible: 2, reservado: 0 });
  await expect(service.crear(order('a', [{ productoId: '1', cantidad: 2 }]))).rejects.toMatchObject({ code: 'CONFLICTO' });
});

test('error en segundo producto revierte todo', async () => {
  const store = fakeStore({ 1: product(2), 2: product(2) }); store.failOn = '2';
  const service = createReservas(store);
  await expect(service.crear(order('a', [{ productoId: '2', cantidad: 1 }, { productoId: '1', cantidad: 1 }]))).rejects.toThrow();
  expect(store.snapshot().movements).toHaveLength(0);
  expect(store.snapshot().products['1'].disponible).toBe(2);
  expect(store.snapshot().claims).toEqual({});
});

test('plazos por método y validación cerrada', async () => {
  const store = fakeStore({ 1: product(5) }); const service = createReservas(store);
  for (const [metodo, minutes] of [['tarjeta', 15], ['transferencia', 1440], ['efectivo', 30]]) {
    expect((await service.crear({ ...order(metodo), metodo })).minutes).toBe(minutes);
  }
  await expect(service.crear(order('invalido', [{ productoId: '1', cantidad: 0 }]))).rejects.toMatchObject({ code: 'INVALIDO' });
  await expect(service.confirmarEfectivo('tarjeta', '7', 'motivo')).rejects.toMatchObject({ code: 'TRANSICION' });
  expect((await service.confirmarEfectivo('efectivo', '7', 'motivo')).estado).toBe('confirmada');
  expect(() => createReservas()).toThrow('NO_DISPONIBLE');
});

test('fallo de almacenamiento no produce éxito', async () => {
  const service = createReservas({ transaction: async () => { throw new Error('DB'); }, get: async () => { throw new Error('DB'); } });
  await expect(service.crear(order('a'))).rejects.toThrow('DB');
  await expect(service.consultar('a')).rejects.toThrow('DB');
});
