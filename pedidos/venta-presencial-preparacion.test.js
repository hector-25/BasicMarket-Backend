'use strict';
const { createPreparacionVenta } = require('./venta-presencial-preparacion');
const actor = { id: '7', rol: 'cajero' };
const clave = '22222222-2222-4222-8222-222222222222';
const cajaId = '11111111-1111-4111-8111-111111111111';
const input = { clave, cajaId, items: [{ productoId: '2', cantidad: 1 }, { productoId: '1', cantidad: 2 }], totalEsperadoCentavos: '500', efectivoRecibidoCentavos: '1000' };

test('prepara solo con cotización del servidor y ordena snapshot', async () => {
  const store = { buscar: jest.fn(async () => null), preparar: jest.fn(async () => ({ operacion: { clave, estado: 'pendiente' } })) };
  const cotizar = jest.fn(async () => ({ items: [], totalCentavos: '500' }));
  const result = await createPreparacionVenta({ store, cotizar })(actor, input);
  expect(result.operacion.estado).toBe('pendiente');
  expect(cotizar.mock.calls[0][1].items[0].productoId).toBe('1');
  expect(store.preparar.mock.calls[0][0].hash).toHaveLength(32);
});
test('recuperación no recalcula ni vuelve a consultar catálogo', async () => {
  const store = { buscar: jest.fn(async () => ({ operacion: { clave, estado: 'incierto' } })), preparar: jest.fn() };
  const cotizar = jest.fn();
  expect((await createPreparacionVenta({ store, cotizar })(actor, input)).operacion.estado).toBe('incierto');
  expect(cotizar).not.toHaveBeenCalled(); expect(store.preparar).not.toHaveBeenCalled();
});
test('dependencia fallida o efectivo insuficiente no preparan', async () => {
  const store = { buscar: jest.fn(async () => null), preparar: jest.fn() };
  await expect(createPreparacionVenta({ store, cotizar: async () => { throw new Error(); } })(actor, input)).rejects.toThrow();
  await expect(createPreparacionVenta({ store, cotizar: async () => ({ totalCentavos: '1001' }) })(actor, input)).rejects.toMatchObject({ code: 'INVALIDO' });
  expect(store.preparar).not.toHaveBeenCalled();
});
test('importe revisado diferente se rechaza sin preparar ni cobrar', async () => {
  const store = { buscar: jest.fn(async () => null), preparar: jest.fn() };
  await expect(createPreparacionVenta({ store, cotizar: async () => ({ totalCentavos: '501' }) })(actor, input)).rejects.toMatchObject({ code: 'PRECIO' });
  expect(store.preparar).not.toHaveBeenCalled();
});
