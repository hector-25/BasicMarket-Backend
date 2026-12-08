'use strict';

const express = require('express');
const request = require('supertest');
const { createServiceAuth } = require('../../interno/servicio');
const { createVentaPresencialRouter } = require('./venta-presencial-http');
const id = 'a0000000-0000-4000-8000-000000000000';
const auth = createServiceAuth({ key: 'k'.repeat(32), service: 'pedidos' });
function setup() {
  const venta = { proteger: jest.fn(async () => ({ id, protegida: true })), consumir: jest.fn(async () => ({ id, estado: 'consumida' })), consultar: jest.fn(async () => ({ id, estado: 'reservada', protegida: true })) };
  const app = express(); app.use('/api/catalogo/interno', createVentaPresencialRouter({ serviceAuth: auth, venta }));
  return { app, venta };
}
test.each(['proteger', 'consumir'])('%s exige autenticación HMAC y datos válidos', async (action) => {
  const { app, venta } = setup(); const url = `/api/catalogo/interno/ventas-presenciales/${id}/${action}`;
  expect((await request(app).post(url).send({ actorId: '1' })).status).toBe(401);
  expect((await request(app).post(url).set('x-service-token', auth.token()).send({ actorId: '1', extra: true })).status).toBe(400);
  const response = await request(app).post(url).set('x-service-token', auth.token()).send({ actorId: '1' });
  expect(response.status).toBe(200); expect(venta[action]).toHaveBeenCalledWith(id, '1');
});
test('consulta exige HMAC, devuelve estado y falla cerrada ante incoherencia', async () => {
  const { app, venta } = setup(); const url = `/api/catalogo/interno/ventas-presenciales/${id}`;
  expect((await request(app).get(url)).status).toBe(401);
  const ok = await request(app).get(url).set('x-service-token', auth.token());
  expect(ok.body).toEqual({ reserva: { id, estado: 'reservada', protegida: true } });
  venta.consultar.mockRejectedValue(Object.assign(new Error(), { code: 'INTEGRIDAD' }));
  expect((await request(app).get(url).set('x-service-token', auth.token())).status).toBe(503);
});
test('fallo de dependencia o commit incierto nunca afirma éxito', async () => {
  const { app, venta } = setup(); venta.consumir.mockRejectedValue(Object.assign(new Error('fallo'), { code: 'COMMIT_INCIERTO' }));
  const response = await request(app).post(`/api/catalogo/interno/ventas-presenciales/${id}/consumir`).set('x-service-token', auth.token()).send({ actorId: '1' });
  expect(response.status).toBe(503); expect(response.body.incierto).toBe(true);
});
test('rechaza actor no autorizado con 403', async () => {
  const { app, venta } = setup(); venta.proteger.mockRejectedValue(Object.assign(new Error(), { code: 'DENEGADO' }));
  const response = await request(app).post(`/api/catalogo/interno/ventas-presenciales/${id}/proteger`).set('x-service-token', auth.token()).send({ actorId: '2' });
  expect(response.status).toBe(403);
});
