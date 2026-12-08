'use strict';
const { createGuardiaVentaPresencial } = require('./guardia-venta-presencial');
const { createCatalogoPresencialClient } = require('./catalogo-presencial-client');
const clave = '22222222-2222-4222-8222-222222222222';
const id = '11111111-1111-4111-8111-111111111111';
const row = { clave, ventaId: id, cajaId: id, cajeroId: '7', reservaId: clave, estado: 'cobro_retenido', cajaProtegida: true, importeCentavos: '100', efectivoRecibidoCentavos: '200' };
const good = { kind: 'ok', reserva: { id: clave, estado: 'reservada', protegida: true } };
test('guardia exige estado durable y evidencia de Catálogo', async () => {
  const fn = createGuardiaVentaPresencial({ store: { obtenerGuardia: async () => row }, catalogo: { consultar: async () => good }, preflight: async () => true });
  expect(await fn(clave)).toMatchObject({ clave, reservaProtegida: true, cajaProtegida: true, estado: 'cobro_retenido' });
});
test.each([
  { kind: 'unknown' }, { kind: 'ok', reserva: { id: clave, estado: 'liberada', protegida: false } },
  { kind: 'ok', reserva: { id: id, estado: 'reservada', protegida: true } },
  { kind: 'ok', reserva: { id: clave, estado: 'reservada', protegida: false } }
])('guardia no afirma protección con evidencia ambigua', async (evidence) => {
  const fn = createGuardiaVentaPresencial({ store: { obtenerGuardia: async () => row }, catalogo: { consultar: async () => evidence }, preflight: async () => true });
  await expect(fn(clave)).rejects.toMatchObject({ code: 'INCIERTO' });
});
test('guardia deniega caja sin protección', async () => {
  const catalogo = { consultar: jest.fn() };
  const fn = createGuardiaVentaPresencial({ store: { obtenerGuardia: async () => ({ ...row, cajaProtegida: false }) }, catalogo, preflight: async () => true });
  await expect(fn(clave)).rejects.toMatchObject({ code: 'INCIERTO' }); expect(catalogo.consultar).not.toHaveBeenCalled();
});
test('sin preflight de caja no consulta ni autoriza cobro', async () => {
  const store = { obtenerGuardia: jest.fn() }; const catalogo = { consultar: jest.fn() };
  await expect(createGuardiaVentaPresencial({ store, catalogo })(clave)).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(store.obtenerGuardia).not.toHaveBeenCalled(); expect(catalogo.consultar).not.toHaveBeenCalled();
});
test('cliente HMAC valida identidad, estado y ausencia no es evidencia', async () => {
  const fetchImpl = jest.fn(async () => ({ status: 200, json: async () => ({ reserva: good.reserva }) }));
  const client = createCatalogoPresencialClient({ serviceAuth: { token: () => 'token-ficticio' }, fetchImpl });
  expect(await client.consultar(clave)).toEqual(good);
  expect(fetchImpl.mock.calls[0][1].headers['x-service-token']).toBe('token-ficticio');
  const missing = createCatalogoPresencialClient({ serviceAuth: { token: () => 'token-ficticio' }, fetchImpl: async () => ({ status: 404 }) });
  expect(await missing.consultar(clave)).toEqual({ kind: 'unknown' });
});
