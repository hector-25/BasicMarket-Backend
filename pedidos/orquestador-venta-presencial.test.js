'use strict';
const { createOrquestadorVentaPresencial } = require('./orquestador-venta-presencial');
const clave = '22222222-2222-4222-8222-222222222222';
const id = '11111111-1111-4111-8111-111111111111';
const actor = { id: '7', rol: 'cajero' };
const pago = { clave, reservaId: clave, ventaId: id, cajaId: id, cajeroId: '7', importeCentavos: '460', estado: 'pagado' };
function setup() {
  const v = { id, clave, cajaId: id, actorId: '7', items: [{ productoId: '1', cantidad: 2 }], totalEsperadoCentavos: '460', totalCentavos: '460', efectivoRecibidoCentavos: '500', fase: 'preparada' };
  const store = { obtener: jest.fn(async () => ({ ...v })), registrarReserva: jest.fn(async () => { v.fase = 'reservada'; }), retenerCobro: jest.fn(async () => { v.fase = 'cobro_retenido'; }), registrarPago: jest.fn(async () => { v.fase = 'pagada'; }), completar: jest.fn(async () => { v.fase = 'completada'; v.resultado = { venta: { estado: 'completada' } }; return v.resultado; }) };
  const reservas = { crear: jest.fn(async () => ({ id: clave, estado: 'reservada', totalCentavos: '460' })) };
  const catalogo = { proteger: jest.fn(async () => ({ kind: 'ok' })), consultar: jest.fn(async () => ({ kind: 'ok', reserva: { id: clave, estado: 'reservada', protegida: true } })), consumir: jest.fn(async () => ({ kind: 'ok', reserva: { id: clave, estado: 'consumida' } })) };
  const pagos = { cobrar: jest.fn(async () => ({ kind: 'ok', pago })), consultar: jest.fn(async () => ({ kind: 'ok', pago })) };
  return { v, store, reservas, catalogo, pagos, preparar: jest.fn(async () => ({})) };
}
test('avanza únicamente tras registrar cada evidencia', async () => {
  const ports = setup(); const service = createOrquestadorVentaPresencial(ports);
  expect(await service.avanzar(actor, { clave })).toEqual({ venta: { estado: 'completada' } });
  expect(ports.store.retenerCobro).toHaveBeenCalled(); expect(ports.pagos.consultar).toHaveBeenCalled();
  await service.avanzar(actor, { clave }); expect(ports.pagos.cobrar).toHaveBeenCalledTimes(1);
});
test('precio de reserva divergente impide cobro', async () => {
  const ports = setup(); ports.reservas.crear.mockResolvedValue({ id: clave, estado: 'reservada', totalCentavos: '461' });
  await expect(createOrquestadorVentaPresencial(ports).avanzar(actor, { clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(ports.pagos.cobrar).not.toHaveBeenCalled(); expect(ports.catalogo.proteger).not.toHaveBeenCalled();
});
test('protección incierta nunca cobra', async () => {
  const ports = setup(); ports.catalogo.consultar.mockResolvedValue({ kind: 'unknown' });
  await expect(createOrquestadorVentaPresencial(ports).avanzar(actor, { clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(ports.pagos.cobrar).not.toHaveBeenCalled(); expect(ports.store.retenerCobro).not.toHaveBeenCalled();
});
test('timeout de cobro mantiene barrera sin consumir', async () => {
  const ports = setup(); ports.pagos.cobrar.mockResolvedValue({ kind: 'unknown' });
  ports.pagos.consultar.mockResolvedValue({ kind: 'unknown' });
  await expect(createOrquestadorVentaPresencial(ports).avanzar(actor, { clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(ports.v.fase).toBe('cobro_retenido'); expect(ports.catalogo.consumir).not.toHaveBeenCalled();
});
test('recupera el commit de pago perdido consultando la misma clave', async () => {
  const ports = setup(); ports.pagos.cobrar.mockRejectedValue(new Error('timeout'));
  const result = await createOrquestadorVentaPresencial(ports).avanzar(actor, { clave });
  expect(result.venta.estado).toBe('completada');
  expect(ports.pagos.cobrar).toHaveBeenCalledTimes(1);
  expect(ports.pagos.consultar).toHaveBeenCalledWith(clave);
  expect(ports.store.registrarPago).toHaveBeenCalledWith(actor, clave, pago);
});
test('consulta de recuperación con identidad distinta no autoriza consumo', async () => {
  const ports = setup(); ports.pagos.cobrar.mockResolvedValue({ kind: 'unknown' });
  ports.pagos.consultar.mockResolvedValue({ kind: 'ok', pago: { ...pago, cajaId: clave } });
  await expect(createOrquestadorVentaPresencial(ports).avanzar(actor, { clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(ports.store.registrarPago).not.toHaveBeenCalled();
  expect(ports.catalogo.consumir).not.toHaveBeenCalled();
});
test('consulta de recuperación fallida no autoriza consumo ni libera la barrera', async () => {
  const ports = setup(); ports.pagos.cobrar.mockRejectedValue(new Error('timeout'));
  ports.pagos.consultar.mockRejectedValue(new Error('timeout'));
  await expect(createOrquestadorVentaPresencial(ports).avanzar(actor, { clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(ports.v.fase).toBe('cobro_retenido');
  expect(ports.catalogo.consumir).not.toHaveBeenCalled();
});
test('fallo al consumir no completa venta', async () => {
  const ports = setup(); ports.catalogo.consumir.mockResolvedValue({ kind: 'unknown' });
  await expect(createOrquestadorVentaPresencial(ports).avanzar(actor, { clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(ports.v.fase).toBe('pagada'); expect(ports.store.completar).not.toHaveBeenCalled();
});
