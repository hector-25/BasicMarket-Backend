'use strict';

const express = require('express');
const request = require('supertest');
const { createReservationsRouter } = require('../catalogo/reservas/http');

const id = '22222222-2222-4222-8222-222222222222';
const actor = { actorId: '9', motivo: 'pedido' };
const items = [{ productoId: '1', cantidad: 2 }];

function setup(reservas = {}, limpieza = null) {
  const serviceAuth = {
    middleware: (req, res, next) => req.get('x-service-token') === 'ok' ? next() : res.status(401).json({}),
    valid: () => true
  };
  const app = express();
  app.use('/api/catalogo/interno', createReservationsRouter({ reservas: { crear: jest.fn(), consultar: jest.fn(), confirmarEfectivo: jest.fn(), liberar: jest.fn(), consumir: jest.fn(), ...reservas }, serviceAuth, limpieza }));
  return app;
}
const post = (app, path, body) => request(app).post(path).set('x-service-token', 'ok').send(body);

test('exige credencial de servicio en toda la frontera interna', async () => {
  const app = setup();
  expect((await request(app).post('/api/catalogo/interno/reservas').send({})).status).toBe(401);
  expect((await request(app).get(`/api/catalogo/interno/reservas/${id}`)).status).toBe(401);
  expect((await request(app).post('/api/catalogo/interno/reservas/vencidas/limpiar').send({})).status).toBe(401);
});

test('valida cuerpo y rechaza campos ajenos antes de reservar', async () => {
  const crear = jest.fn();
  const app = setup({ crear });
  expect((await post(app, '/api/catalogo/interno/reservas', { id, ...actor, metodo: 'efectivo', items, extra: true })).status).toBe(400);
  expect((await post(app, '/api/catalogo/interno/reservas', { id, ...actor, metodo: 'tarjeta', items })).status).toBe(400);
  expect((await post(app, '/api/catalogo/interno/reservas', { id: 'x', ...actor, metodo: 'efectivo', items })).status).toBe(400);
  expect((await post(app, '/api/catalogo/interno/reservas', { id, ...actor, metodo: 'efectivo', items: [] })).status).toBe(400);
  expect(crear).not.toHaveBeenCalled();
});

test('crea la reserva y traduce conflictos sin filtrar detalles', async () => {
  const reserva = { id, estado: 'reservada', items: [{ productoId: '1', cantidad: 2, precio: '1.60' }] };
  const crear = jest.fn(async () => reserva);
  const ok = await post(setup({ crear }), '/api/catalogo/interno/reservas', { id, ...actor, metodo: 'efectivo', items });
  expect(ok.status).toBe(200);
  expect(ok.body.reserva).toEqual(reserva);
  expect(crear).toHaveBeenCalledWith({ id, ...actor, metodo: 'efectivo', items });

  const stock = await post(setup({ crear: async () => { throw Object.assign(new Error(), { code: 'STOCK_O_PRODUCTO' }); } }),
    '/api/catalogo/interno/reservas', { id, ...actor, metodo: 'efectivo', items });
  expect(stock.status).toBe(409);
  expect(stock.body.codigo).toBe('STOCK');

  const uncertain = await post(setup({ crear: async () => { throw Object.assign(new Error(), { code: 'COMMIT_INCIERTO' }); } }),
    '/api/catalogo/interno/reservas', { id, ...actor, metodo: 'efectivo', items });
  expect(uncertain.status).toBe(503);
  expect(uncertain.body.incierto).toBe(true);
});

test('consultar, confirmar, liberar y consumir pasan actor y motivo', async () => {
  const consultar = jest.fn(async () => ({ id, estado: 'reservada' }));
  const confirmarEfectivo = jest.fn(async () => ({ id, estado: 'confirmada' }));
  const liberar = jest.fn(async () => ({ id, estado: 'liberada' }));
  const consumir = jest.fn(async () => ({ id, estado: 'consumida' }));
  const app = setup({ consultar, confirmarEfectivo, liberar, consumir });
  expect((await request(app).get(`/api/catalogo/interno/reservas/${id}`).set('x-service-token', 'ok')).status).toBe(200);
  expect((await post(app, `/api/catalogo/interno/reservas/${id}/confirmar`, actor)).status).toBe(200);
  expect(confirmarEfectivo).toHaveBeenCalledWith(id, '9', 'pedido');
  expect((await post(app, `/api/catalogo/interno/reservas/${id}/liberar`, actor)).status).toBe(200);
  expect((await post(app, `/api/catalogo/interno/reservas/${id}/consumir`, actor)).status).toBe(200);
  expect(liberar).toHaveBeenCalledWith(id, '9', 'pedido');
  expect(consumir).toHaveBeenCalledWith(id, '9', 'pedido');
});

test('la limpieza automática permanece cerrada sin migración y servicio', async () => {
  const app = setup({}, null);
  expect((await post(app, '/api/catalogo/interno/reservas/vencidas/limpiar', {})).status).toBe(503);
  const listo = setup({}, { liberarVencidas: jest.fn(async () => 2) });
  const response = await post(listo, '/api/catalogo/interno/reservas/vencidas/limpiar', {});
  expect(response.status).toBe(200);
  expect(response.body.liberadas).toBe(2);
});
