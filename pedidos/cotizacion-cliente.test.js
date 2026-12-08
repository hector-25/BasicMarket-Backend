'use strict';

const { createCotizacionCliente } = require('./cotizacion-cliente');
const actor = { id: '7', rol: 'cliente' };
const id = '11111111-1111-4111-8111-111111111111';
const input = { modalidad: 'domicilio', direccion: 'Calle 1', metodoPago: 'efectivo', cupon: 'DESCUENTO' };
function setup() {
  const core = {
    preview: jest.fn(async () => ({ items: [{ productoId: '1', nombre: 'Arroz', cantidad: 3, precioCentavos: '101', subtotalCentavos: '303' }], subtotalCentavos: '303' })),
    coupon: jest.fn(async () => ({ id: '2', porcentaje: 50 })),
    couponUsed: jest.fn(async () => false), tarifaCliente: jest.fn(async () => '75')
  };
  return { core, cotizar: createCotizacionCliente({ core, uuid: () => id }) };
}

test('cotiza carrito, cupón y tarifa con redondeo en centavos sin reservar', async () => {
  const { core, cotizar } = setup();
  const result = await cotizar(actor, input);
  expect(result).toEqual({ id, clienteId: '7', ...input, cupon: { id: '2', codigo: 'DESCUENTO', porcentaje: 50 },
    items: [{ productoId: '1', nombre: 'Arroz', cantidad: 3, precioCentavos: '101', subtotalCentavos: '303' }],
    subtotalCentavos: '303', descuentoCentavos: '152', tarifaCentavos: '75', totalCentavos: '226' });
  expect(core.couponUsed).toHaveBeenCalledWith('7', '2');
  expect(core.tarifaCliente).toHaveBeenCalledWith(actor);
});
test('retiro sin cupón no consulta tarifa ni cupón', async () => {
  const { core, cotizar } = setup();
  const result = await cotizar(actor, { modalidad: 'retiro', direccion: null, metodoPago: 'efectivo', cupon: null });
  expect(result).toMatchObject({ tarifaCentavos: '0', descuentoCentavos: '0', totalCentavos: '303' });
  expect(core.tarifaCliente).not.toHaveBeenCalled();
  expect(core.coupon).not.toHaveBeenCalled();
});
test.each([
  [{ ...actor, rol: 'cajero' }, input, 'DENEGADO'],
  [actor, { ...input, totalCentavos: '1' }, 'INVALIDO'],
  [actor, { ...input, direccion: ' ' }, 'INVALIDO'],
  [actor, { ...input, metodoPago: 'transferencia' }, 'METODO'],
  [actor, { ...input, metodoPago: 'tarjeta' }, 'METODO']
])('rechaza rol o carga no permitida %#', async (who, body, code) => {
  const { core, cotizar } = setup();
  await expect(cotizar(who, body)).rejects.toMatchObject({ code });
  expect(core.preview).not.toHaveBeenCalled();
});
test('rechaza cupón usado y carrito vacío', async () => {
  const { core, cotizar } = setup();
  core.couponUsed.mockResolvedValueOnce(true);
  await expect(cotizar(actor, input)).rejects.toMatchObject({ code: 'CUPON' });
  core.preview.mockResolvedValueOnce({ items: [], subtotalCentavos: '0' });
  await expect(cotizar(actor, input)).rejects.toMatchObject({ code: 'CARRITO' });
});
test('no acepta importes internos inconsistentes ni overflow', async () => {
  const { core, cotizar } = setup();
  core.preview.mockResolvedValueOnce({ items: [{ productoId: '1', nombre: 'Arroz', cantidad: 1, precioCentavos: '2', subtotalCentavos: '1' }], subtotalCentavos: '1' });
  await expect(cotizar(actor, input)).rejects.toMatchObject({ code: 'INVARIANTE' });
  core.tarifaCliente.mockResolvedValueOnce('18446744073709551615');
  await expect(cotizar(actor, input)).rejects.toMatchObject({ code: 'INVARIANTE' });
});
test('propaga fallo de dependencia sin producir cotización', async () => {
  const { core, cotizar } = setup();
  core.preview.mockRejectedValueOnce(Object.assign(new Error('servicio'), { code: 'NO_DISPONIBLE' }));
  await expect(cotizar(actor, input)).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
});
