'use strict';

const request = require('supertest');
const { createApp } = require('./app');
const { createResumenPagos } = require('./adaptadores/mysql-resumen');
const { createPagosPool } = require('./database');
const { createAuthorization } = require('../catalogo/authorization');

const path = '/api/pagos/resumen';
function setup({ total = '42', role = 'administrador', status = 200, execute } = {}) {
  const pool = { execute: execute || jest.fn(async () => [[{ total }]]) };
  const fetchImpl = jest.fn(async () => ({ status, json: async () => ({ usuario: { id: '1', rol: role } }) }));
  const app = createApp({ resumen: createResumenPagos({ pool }), authorize: createAuthorization({ fetchImpl }) });
  return { app, pool, fetchImpl };
}

test('cuenta todos los intentos pagados y solo expone el entero', async () => {
  const { app, pool } = setup();
  const response = await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200);
  expect(response.body).toEqual({ pagosConfirmados: 42 });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(pool.execute).toHaveBeenCalledWith("SELECT CAST(COUNT(*) AS CHAR) AS total FROM intento_pago WHERE estado = 'pagado'");
});

test('cero solo se devuelve tras consulta exitosa', async () => {
  const { app } = setup({ total: '0' });
  expect((await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200)).body).toEqual({ pagosConfirmados: 0 });
});

test.each(['cliente', 'cajero', 'repartidor'])('deniega rol %s', async (role) => {
  const { app, pool } = setup({ role });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(403);
  expect(pool.execute).not.toHaveBeenCalled();
});

test('sin sesión o sin dependencia de sesión falla cerrado', async () => {
  const { app, pool } = setup({ status: 503 });
  await request(app).get(path).expect(401);
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503);
  expect(pool.execute).not.toHaveBeenCalled();
});

test.each([null, '', '-1', '1.5', '01', '9007199254740992'])('rechaza conteo inválido %s', async (total) => {
  const { app } = setup({ total });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
});

test('falla de esquema o pool no filtra detalles y libera rutas financieras', async () => {
  const { app } = setup({ execute: jest.fn(async () => { throw new Error('detalle sensible'); }) });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
  await request(app).post('/api/pagos/efectivo').expect(503);
  await request(app).post('/api/pagos/transferencia').expect(503);
  await request(createApp()).get(path).expect(503);
  expect(() => createResumenPagos()).toThrow();
});

test('flag propio crea pool solo con configuración válida sin activar efectivo', () => {
  const createPool = jest.fn(() => ({ execute: jest.fn() }));
  const env = { NODE_ENV: 'development', PAGOS_DB_HOST: '127.0.0.1', PAGOS_DB_USER: 'usuario_ficticio', PAGOS_DB_PASSWORD: 'valor_ficticio', PAGOS_RESUMEN_ENABLED: 'true' };
  expect(createPagosPool(env, createPool)).toBeTruthy();
  expect(createPool.mock.calls[0][0].database).toBe('basicmarket_pagos_mvp');
  expect(createPagosPool({ ...env, PAGOS_RESUMEN_ENABLED: 'false' }, createPool)).toBeNull();
  expect(createPagosPool({ ...env, PAGOS_DB_HOST: 'otro' }, createPool)).toBeNull();
  expect(createPagosPool({ ...env, PAGOS_DB_PASSWORD: '' }, createPool)).toBeNull();
});
