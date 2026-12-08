'use strict';
const request = require('supertest');
const { createApp } = require('./app');
const { createEfectivoPresencial } = require('./efectivo-presencial');
const { createServiceAuth } = require('../interno/servicio');
const clave = '11111111-1111-4111-8111-111111111111';
const ventaId = '22222222-2222-4222-8222-222222222222';
const cajaId = '44444444-4444-4444-8444-444444444444';
const input = { clave, ventaId, cajaId, cajeroId: '7' };
const key = 'f'.repeat(48);
function setup() {
  let registro;
  const guardia = { verificar: jest.fn(async () => ({ ...input, reservaId: clave, cajaProtegida: true,
    reservaProtegida: true, estado: 'cobro_retenido', importeCentavos: '500', efectivoRecibidoCentavos: '500' })) };
  const store = { registrar: jest.fn(async (v) => {
    if (registro && JSON.stringify(registro) !== JSON.stringify(v)) throw Object.assign(new Error(), { code: 'CONFLICTO' });
    registro = v; return { ...v, estado: 'pagado' };
  }), consultar: jest.fn(async (k) => registro && k === registro.clave ? { ...registro, estado: 'pagado' } : null) };
  const presencial = createEfectivoPresencial({ guardia, store });
  const pedidosAuth = createServiceAuth({ key, service: 'pedidos' });
  const catalogoAuth = createServiceAuth({ key, service: 'catalogo' });
  return { guardia, store, presencial, pedidosAuth, catalogoAuth, app: createApp({ presencial, pedidosAuth, catalogoAuth }) };
}
const ruta = '/api/interno/pagos/ventas-presenciales';
test('HMAC, guardia, reintento y evidencia mínima para Catálogo', async () => {
  const f = setup();
  await request(f.app).post(ruta).send(input).expect(401);
  await request(f.app).post(ruta).set('x-service-token', f.catalogoAuth.token()).send(input).expect(401);
  for (let i = 0; i < 2; i++) await request(f.app).post(ruta).set('x-service-token', f.pedidosAuth.token()).send(input).expect(200);
  expect(f.store.registrar.mock.calls[0]).toEqual(f.store.registrar.mock.calls[1]);
  const r = await request(f.app).get(`${ruta}/${clave}`).set('x-service-token', f.catalogoAuth.token()).expect(200);
  expect(r.body).toEqual({ clave, reservaId: clave, estado: 'pagado', irreversible: true });
});
test.each([{ cajaProtegida: false }, { reservaProtegida: false }, { estado: 'otro' }, { reservaId: ventaId }, { cajaId: ventaId }, { efectivoRecibidoCentavos: '499' }])('rechaza guardia inconsistente %j', async (cambio) => {
  const f = setup(); f.guardia.verificar.mockResolvedValue({ ...(await f.guardia.verificar()), ...cambio });
  await request(f.app).post(ruta).set('x-service-token', f.pedidosAuth.token()).send(input).expect(503);
  expect(f.store.registrar).not.toHaveBeenCalled();
});
test('entrada inválida y dependencia caída fallan cerradas', async () => {
  const f = setup();
  await request(f.app).post(ruta).set('x-service-token', f.pedidosAuth.token()).send({ ...input, importeCentavos: '1' }).expect(400);
  f.guardia.verificar.mockRejectedValue(new Error('timeout'));
  await request(f.app).post(ruta).set('x-service-token', f.pedidosAuth.token()).send(input).expect(503);
  expect(f.store.registrar).not.toHaveBeenCalled();
});
test('sin inyección las rutas permanecen cerradas', async () => {
  await request(createApp()).post(ruta).send(input).expect(404);
});
