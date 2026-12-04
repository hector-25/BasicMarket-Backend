'use strict';

const express = require('express');
const request = require('supertest');
const { createApp: createGateway } = require('../gateway/app');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createApp: createPagos } = require('../pagos/app');
const { createOrderService } = require('../pedidos/servicio');
const { createReservationsRouter } = require('../catalogo/reservas/http');

const id = '11111111-1111-4111-8111-111111111111';
const rutas = [
  ['post', '/api/pagos/transferencia'],
  ['post', `/api/pagos/transferencia/${id}/comprobante`],
  ['get', `/api/pagos/transferencia/${id}/comprobante`],
  ['get', '/api/pagos/transferencias/pendientes'],
  ['post', `/api/pagos/transferencia/${id}/revision`]
];

test('Gateway no reenvía transferencia aunque efectivo y configuración estén habilitados', async () => {
  const fetchImpl = jest.fn();
  const proxy = createPagosProxy({ fetchImpl, efectivoEnabled: true, configuracionBancariaEnabled: true });
  const app = createGateway(undefined, null, null, null, null, proxy);
  for (const [method, url] of rutas) {
    const response = await request(app)[method](url);
    expect(response.status).toBe(503);
    expect(response.headers['cache-control']).toBe('no-store');
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('Pagos conserva transferencia cerrada incluso con efectivo y configuración inyectados', async () => {
  const authorize = jest.fn(() => (_req, _res, next) => next());
  const efectivo = { cobrar: jest.fn(), consultar: jest.fn() };
  const configuracionBancaria = { obtener: jest.fn(), guardar: jest.fn() };
  const app = createPagos({ efectivo, configuracionBancaria, authorize });
  for (const [method, url] of rutas) {
    const response = await request(app)[method](url);
    expect(response.status).toBe(503);
    expect(response.headers['cache-control']).toBe('no-store');
  }
  expect(efectivo.cobrar).not.toHaveBeenCalled();
  expect(efectivo.consultar).not.toHaveBeenCalled();
  expect(configuracionBancaria.guardar).not.toHaveBeenCalled();
});

test('Pedidos rechaza transferencia antes de persistir o reservar', async () => {
  const core = { prepare: jest.fn(), readOrder: jest.fn() };
  const reservas = { crear: jest.fn() };
  const service = createOrderService({ core, reservas });
  await expect(service.comprar({ id: '1', rol: 'cliente' }, { metodoPago: 'transferencia' }))
    .rejects.toMatchObject({ code: 'METODO' });
  expect(core.prepare).not.toHaveBeenCalled();
  expect(reservas.crear).not.toHaveBeenCalled();
});

test('frontera interna de Catálogo rechaza reserva de transferencia sin mutar inventario', async () => {
  const reservas = { crear: jest.fn() };
  const serviceAuth = { middleware: (_req, _res, next) => next() };
  const app = express();
  app.use(createReservationsRouter({ reservas, serviceAuth }));
  const response = await request(app).post('/reservas').send({
    id, actorId: '1', motivo: 'pedido', metodo: 'transferencia',
    items: [{ productoId: '1', cantidad: 1 }]
  });
  expect(response.status).toBe(400);
  expect(reservas.crear).not.toHaveBeenCalled();
});
