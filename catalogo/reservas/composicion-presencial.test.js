'use strict';

const express = require('express');
const request = require('supertest');
const { createServiceAuth } = require('../../interno/servicio');
const { createComposicionPresencial } = require('./composicion-presencial');
const id = 'a0000000-0000-4000-8000-000000000000';
const key = 'k'.repeat(32);
const auth = createServiceAuth({ key, service: 'pedidos' });
const path = `/api/catalogo/interno/ventas-presenciales/${id}`;
function setup(flag, options = {}) {
  const calls = []; const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {}, destroy: () => {},
    execute: async (sql) => {
      calls.push(sql);
      if (options.missing) throw Object.assign(new Error(), { code: 'ER_NO_SUCH_TABLE' });
      if (sql.includes('vista_guardia_cobro')) return [[{ nombre: 'reservas_stock_guardia_cobro_bu' }]];
      if (sql.includes('vista_guardia_venta_presencial')) return [[{ nombre: 'reservas_venta_presencial_guardia_bu' }]];
      if (sql.startsWith('SELECT estado,motivo')) return [[{ estado: 'reservada', motivo: 'venta_presencial', actorId: '1', resultado: JSON.stringify({ id, estado: 'reservada' }) }]];
      if (sql.startsWith('SELECT reserva_id')) return [[{ reserva_id: id, actorId: '1' }]];
      return [{ affectedRows: 1 }];
    }
  };
  const app = express();
  app.use('/api/catalogo/interno', createComposicionPresencial({ env: { CATALOGO_VENTA_PRESENCIAL_CANDIDATA: flag, INTERNAL_SERVICE_KEY: key }, pool: { getConnection: async () => conn }, gatewayPort: 4000 }));
  app.use((req, res) => res.status(418).end());
  return { app, calls };
}
test.each([undefined, 'false', 'TRUE'])('flag %p deja candidato cerrado sin afectar rutas históricas', async (flag) => {
  const { app, calls } = setup(flag);
  expect((await request(app).get(path)).status).toBe(503);
  expect((await request(app).get('/api/catalogo/interno/reservas/otra')).status).toBe(418);
  expect(calls).toHaveLength(0);
});
test('flag activo exige HMAC y consulta guardias bajo bloqueo', async () => {
  const { app, calls } = setup('true');
  expect((await request(app).get(path)).status).toBe(401);
  const response = await request(app).get(path).set('x-service-token', auth.token());
  expect(response.status).toBe(200);
  expect(response.body).toEqual({ reserva: { id, estado: 'reservada', protegida: true } });
  expect(calls.some((sql) => sql.includes('vista_guardia_venta_presencial'))).toBe(true);
  expect(calls.some((sql) => sql.includes('reservas_stock WHERE id=? FOR UPDATE'))).toBe(true);
});
test('flag activo con esquema ausente falla 503', async () => {
  const { app } = setup('true', { missing: true });
  expect((await request(app).get(path).set('x-service-token', auth.token())).status).toBe(503);
});
