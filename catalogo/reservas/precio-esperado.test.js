'use strict';

const { createReservas } = require('./index');
const { createReservationsRouter } = require('./http');
const express = require('express');
const request = require('supertest');

const id = '11111111-1111-4111-8111-111111111111';
const input = { id, actorId: '7', motivo: 'pedido', metodo: 'efectivo',
  items: [{ productoId: '1', cantidad: 1, precioCentavosEsperado: '125' }] };

function setup(precio = '1.25') {
  const tx = { claim: jest.fn(async () => null), lockProduct: jest.fn(async () => ({ activo: true, disponible: 1, reservado: 0, precio })),
    createReservation: jest.fn(async () => ({ id, estado: 'reservada' })), changeInventory: jest.fn(), finishClaim: jest.fn() };
  return { tx, reservas: createReservas({ transaction: (f) => f(tx), get: jest.fn() }) };
}

test('compara el precio bajo lock antes de crear reserva y mover inventario', async () => {
  const { tx, reservas } = setup('1.26');
  await expect(reservas.crear(input)).rejects.toMatchObject({ code: 'PRECIO' });
  expect(tx.lockProduct).toHaveBeenCalledWith('1');
  expect(tx.createReservation).not.toHaveBeenCalled();
  expect(tx.changeInventory).not.toHaveBeenCalled();
});
test('acepta precio coincidente y conserva soporte para cargas legadas', async () => {
  const { tx, reservas } = setup();
  await reservas.crear(input);
  await reservas.crear({ ...input, items: [{ productoId: '1', cantidad: 1 }] });
  expect(tx.changeInventory).toHaveBeenCalledTimes(2);
});
test('rechaza lista parcialmente protegida', async () => {
  const { reservas } = setup();
  await expect(reservas.crear({ ...input, items: [...input.items, { productoId: '2', cantidad: 1 }] })).rejects.toMatchObject({ code: 'INVALIDO' });
});
test('HTTP interno informa precio cambiado y rechaza importe inválido', async () => {
  const { reservas } = setup('1.26');
  const app = express().use(createReservationsRouter({ reservas, serviceAuth: { middleware: (req, res, next) => next() } }));
  const changed = await request(app).post('/reservas').send(input);
  expect(changed.status).toBe(409);
  expect(changed.body.codigo).toBe('PRECIO');
  const invalid = await request(app).post('/reservas').send({ ...input, items: [{ ...input.items[0], precioCentavosEsperado: 125 }] });
  expect(invalid.status).toBe(400);
});
