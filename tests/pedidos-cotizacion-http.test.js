'use strict';

const request = require('supertest');
const { createApp } = require('../pedidos/app');
const { createAuthorization } = require('../catalogo/authorization');
const { createCotizacionClienteStore } = require('../pedidos/cotizacion-cliente-store');
const { createCotizacionConVigenciaServidor } = require('../pedidos/cotizacion-cliente-persistida');

const origin = 'http://localhost:3000';
const csrf = 'b'.repeat(43);
const id = '11111111-1111-4111-8111-111111111111';
const input = { modalidad: 'retiro', direccion: null, metodoPago: 'efectivo', cupon: null };

function setup(role = 'cliente') {
  const connection = { beginTransaction: jest.fn(), execute: jest.fn(async () => [{ affectedRows: 1 }]),
    commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn() };
  const core = { preview: jest.fn(async () => ({ items: [{ productoId: '3', nombre: 'Arroz', cantidad: 2,
    precioCentavos: '120', subtotalCentavos: '240' }], subtotalCentavos: '240' })),
  coupon: jest.fn(), couponUsed: jest.fn(), tarifaCliente: jest.fn() };
  const store = createCotizacionClienteStore({ pool: { getConnection: async () => connection } });
  const cotizacionCliente = createCotizacionConVigenciaServidor({ core, store, uuid: () => id,
    ahora: () => Date.parse('2026-12-07T12:00:00.000Z') });
  const authorize = createAuthorization({ origins: [origin], fetchImpl: async () => ({ status: 200,
    json: async () => ({ usuario: { id: '7', rol: role } }) }) });
  return { app: createApp({ authorize, cotizacionCliente }), core, connection };
}
const send = (app) => request(app).post('/api/pedidos/cotizaciones')
  .set('Cookie', `bm_access=example; bm_csrf=${csrf}`).set('Origin', origin).set('x-csrf-token', csrf);

test('HTTP calcula y persiste la cotización del dueño antes de responder, sin reservar', async () => {
  const { app, core, connection } = setup();
  const response = await send(app).set('x-user-id', '999').send(input);
  expect(response.status).toBe(201);
  expect(response.headers['cache-control']).toBe('no-store');
  expect(response.body.cotizacion).toMatchObject({ id, clienteId: '7', estado: 'emitida',
    vigenteHasta: '2026-12-07T12:05:00.000Z', subtotalCentavos: '240', totalCentavos: '240' });
  expect(core.preview).toHaveBeenCalledWith({ id: '7', rol: 'cliente' });
  expect(connection.execute).toHaveBeenCalledTimes(1);
  expect(connection.execute.mock.calls[0][1][1]).toBe('7');
  expect(connection.commit).toHaveBeenCalledTimes(1);
});

test('rechaza cuerpo inválido, rol ajeno y falta de CSRF sin persistir', async () => {
  const { app, connection } = setup();
  expect((await send(app).send({ ...input, totalCentavos: '1' })).status).toBe(400);
  expect((await send(app).send({ ...input, metodoPago: 'tarjeta' })).status).toBe(409);
  expect((await request(app).post('/api/pedidos/cotizaciones').send(input)).status).toBe(401);
  expect((await request(app).post('/api/pedidos/cotizaciones').set('Cookie', `bm_access=example; bm_csrf=${csrf}`).send(input)).status).toBe(403);
  expect((await send(setup('cajero').app).send(input)).status).toBe(403);
  expect(connection.execute).not.toHaveBeenCalled();
});

test('fallos de catálogo y commit incierto no producen éxito y mantienen cerrada la aprobación', async () => {
  const { app, core, connection } = setup();
  core.preview.mockRejectedValueOnce(new Error('fallo de dependencia'));
  expect((await send(app).send(input)).status).toBe(503);
  expect(connection.execute).not.toHaveBeenCalled();
  connection.commit.mockRejectedValueOnce(new Error('timeout'));
  const uncertain = await send(app).send(input);
  expect(uncertain.status).toBe(503);
  expect(uncertain.body.incierto).toBe(true);
  expect(connection.destroy).toHaveBeenCalled();
  expect((await request(app).post(`/api/pedidos/cotizaciones/${id}/aprobar`)
    .set('Cookie', `bm_access=example; bm_csrf=${csrf}`).set('Origin', origin).set('x-csrf-token', csrf).send({ clave: id })).status).toBe(503);
});
