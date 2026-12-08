'use strict';
const { createReservaVentaPresencial } = require('./reserva-venta-presencial');
const clave = '22222222-2222-4222-8222-222222222222';
const intento = { clave, actorId: '7', items: [{ productoId: '1', cantidad: 2 }], totalEsperadoCentavos: '460', efectivoRecibidoCentavos: '500' };
const reserva = { id: clave, estado: 'reservada', metodo: 'efectivo', items: [{ productoId: '1', cantidad: 2, precio: '2.30' }] };
test('reutiliza frontera de reservas con clave y precios autoritativos', async () => {
  const reservas = { crear: jest.fn(async () => ({ kind: 'ok', reserva })), consultar: jest.fn() };
  expect((await createReservaVentaPresencial({ reservas }).crear(intento)).totalCentavos).toBe('460');
  expect(reservas.crear).toHaveBeenCalledWith({ id: clave, actorId: '7', motivo: 'venta_presencial', metodo: 'efectivo', items: intento.items });
});
test.each([
  { ...reserva, estado: 'liberada' }, { ...reserva, items: [{ productoId: '1', cantidad: 2, precio: '2.31' }] },
  { ...reserva, items: [{ productoId: '1', cantidad: 1, precio: '4.60' }] }, { ...reserva, metodo: 'transferencia' }
])('reserva inconsistente o precio cambiado nunca autoriza siguiente fase', async (value) => {
  const reservas = { crear: async () => ({ kind: 'ok', reserva: value }), consultar: async () => ({ kind: 'ok', reserva: value }) };
  await expect(createReservaVentaPresencial({ reservas }).crear(intento)).rejects.toMatchObject({ code: 'INCIERTO' });
});
test('timeout y 404 no se interpretan como ausencia de reserva', async () => {
  const reservas = { crear: async () => { throw new Error(); }, consultar: async () => ({ kind: 'not_found' }) };
  const service = createReservaVentaPresencial({ reservas });
  await expect(service.crear(intento)).rejects.toMatchObject({ code: 'INCIERTO' });
  await expect(service.consultar(intento)).rejects.toMatchObject({ code: 'INCIERTO' });
});
