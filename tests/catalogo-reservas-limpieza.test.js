'use strict';

const { createLimpieza } = require('../catalogo/reservas/limpieza');

function setup(reservations, expired = true) {
  const log = [];
  const tx = {
    lockExpired: jest.fn(async () => Object.keys(reservations)),
    lockReservation: jest.fn(async (id) => reservations[id] || null),
    isExpired: jest.fn(async () => expired),
    lockProduct: jest.fn(async (id) => ({ activo: true, precio: '1.60', disponible: 5, reservado: 2 })),
    changeInventorySistema: jest.fn(async (data, item, action) => { log.push({ data, item, action }); }),
    transitionSistema: jest.fn(async (reservation, action, actor) => { log.push({ reservation, action, actor }); })
  };
  const store = { transaction: async (work) => work(tx), get: async () => null };
  return { limpieza: createLimpieza({ store }), tx, log };
}

const reserva = (id, estado = 'reservada') => ({ id, estado, metodo: 'efectivo',
  result: { id, estado }, items: [{ productoId: '2', cantidad: 1 }, { productoId: '1', cantidad: 1 }] });

test('libera solo reservas vencidas y usa un actor de sistema explícito', async () => {
  const f = setup({ r1: reserva('r1'), r2: reserva('r2', 'confirmada') });
  expect(await f.limpieza.liberarVencidas({ limite: 10 })).toBe(1);
  expect(f.tx.changeInventorySistema).toHaveBeenCalledTimes(2);
  expect(f.tx.changeInventorySistema.mock.calls[0][0].actorSistema).toBe('sistema_vencimientos');
  expect(f.tx.transitionSistema).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), 'liberar',
    expect.objectContaining({ actorSistema: 'sistema_vencimientos' }));
  // No se escribe en la auditoría humana.
  expect(f.log.some((entry) => entry.actor && entry.actor.actorId)).toBe(false);
});

test('no libera si la base de datos aún no confirma el vencimiento', async () => {
  const f = setup({ r1: reserva('r1') }, false);
  expect(await f.limpieza.liberarVencidas({ limite: 10 })).toBe(0);
  expect(f.tx.changeInventorySistema).not.toHaveBeenCalled();
});

test('valida límite y exige actor de sistema con formato propio', async () => {
  const f = setup({});
  await expect(f.limpieza.liberarVencidas({ limite: 0 })).rejects.toThrow();
  await expect(f.limpieza.liberarVencidas({ limite: 201 })).rejects.toThrow();
  expect(() => createLimpieza({ store: { transaction: async () => {} }, actorSistema: 'humano' })).toThrow();
});
