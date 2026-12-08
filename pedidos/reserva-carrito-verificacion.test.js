'use strict';
const { reservaCoincide } = require('./reserva-carrito-verificacion');

const order = { reserva: { reservaId: 'r' }, items: [
  { productoId: '1', cantidad: 2, precioCentavos: '150' },
  { productoId: '2', cantidad: 1, precioCentavos: '200' }
] };
const reserva = { id: 'r', estado: 'reservada', items: [
  { productoId: '2', cantidad: 1, precio: '2.00' },
  { productoId: '1', cantidad: 2, precio: '1.50' }
] };

test('acepta exclusivamente reservas vigentes con los componentes exactos', () => {
  expect(reservaCoincide(order, reserva)).toBe(true);
  expect(reservaCoincide(order, { ...reserva, estado: 'confirmada' })).toBe(true);
  for (const invalid of [null, { ...reserva, id: 'otra' }, { ...reserva, estado: 'liberada' },
    { ...reserva, estado: 'incierta' }, { ...reserva, items: [reserva.items[0], reserva.items[0]] },
    { ...reserva, items: [{ ...reserva.items[0], precio: '2.01' }, reserva.items[1]] },
    { ...reserva, items: [{ ...reserva.items[0], cantidad: 2 }, reserva.items[1]] }]) {
    expect(reservaCoincide(order, invalid)).toBe(false);
  }
});
