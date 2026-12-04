'use strict';
const request = require('supertest');
const { createUsuariosAdmin } = require('../autenticacion/usuarios-admin');
const { createApp } = require('../autenticacion/app');
const { createAdminProxy } = require('../gateway/admin-proxy');
const express = require('express');
const { createApp: createGatewayApp } = require('../gateway/app');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createCsrf } = require('../autenticacion/http/csrf');

test('lista datos permitidos y parametriza filtros', async () => {
  const pool = { execute: jest.fn().mockResolvedValue([[{ id: '2', nombre: 'N', apellido: 'A', correo: 'a@example.invalid', telefono: '123456', rol: 'cajero', habilitado: 1, hash_bcrypt: 'no exponer' }]]) };
  const result = await createUsuariosAdmin(pool).listar({ q: 'a%_', rol: 'cajero', estado: 'activo' });
  expect(result.body.usuarios[0]).toEqual({ id: '2', nombre: 'N', apellido: 'A', correo: 'a@example.invalid', telefono: '123456', rol: 'cajero', habilitado: true });
  expect(pool.execute.mock.calls[0][1]).toEqual(['%a=%=_%', '%a=%=_%', '%a=%=_%', 'cajero', 1]);
});
test('rechaza filtros e identificadores inválidos', async () => {
  const repo = createUsuariosAdmin({ execute: jest.fn() });
  expect((await repo.listar({ rol: 'otro' })).status).toBe(400);
  expect((await repo.obtener('0')).status).toBe(400);
});
test('Auth falla cerrado si el repositorio falla', async () => {
  const authorize = () => (req, res, next) => next();
  const runtime = { usuariosAdmin: { listar: async () => { throw new Error(); } } };
  const app = createApp(undefined, runtime, undefined, authorize);
  const res = await request(app).get('/api/admin/usuarios');
  expect(res.status).toBe(503); expect(res.headers['cache-control']).toBe('no-store');
});
test('Gateway deniega otros roles y mantiene escrituras cerradas', async () => {
  const fetchImpl = jest.fn().mockResolvedValue({ status: 200, json: async () => ({ usuario: { id: '2', rol: 'cajero' } }) });
  const app = express(); app.use('/api/admin', createAdminProxy({ fetchImpl }));
  expect((await request(app).get('/api/admin/usuarios').set('Cookie', 'bm_test=x')).status).toBe(403);
  expect((await request(app).post('/api/admin/usuarios').set('Cookie', 'bm_test=x')).status).toBe(403);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
test('Gateway entrega lectura autorizada y falla si Auth no responde', async () => {
  const fetchImpl = jest.fn().mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '1', rol: 'administrador' } }) })
    .mockRejectedValueOnce(new Error('fallo'));
  const app = express(); app.use('/api/admin', createAdminProxy({ fetchImpl }));
  expect((await request(app).get('/api/admin/usuarios').set('Cookie', 'bm_test=x')).status).toBe(503);
});
test('Gateway transmite únicamente respuesta de Auth para administrador', async () => {
  const fetchImpl = jest.fn().mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '1', rol: 'administrador' } }) })
    .mockResolvedValueOnce({ status: 200, text: async () => JSON.stringify({ usuarios: [] }) });
  const app = express(); app.use('/api/admin', createAdminProxy({ fetchImpl }));
  const res = await request(app).get('/api/admin/usuarios').set('Cookie', 'bm_test=x');
  expect(res.status).toBe(200); expect(res.body).toEqual({ usuarios: [] });
  expect(res.headers['cache-control']).toBe('no-store');
});
test('dashboard sin adaptador permanece cerrado antes del proxy administrativo', async () => {
  const admin = jest.fn();
  const app = createGatewayApp(undefined, null, null, null, null, null, null, admin);
  const res = await request(app).get('/api/admin/dashboard');
  expect(res.status).toBe(503); expect(res.headers['cache-control']).toBe('no-store');
  expect(admin).not.toHaveBeenCalled();
});
test('configuración Pedidos: PUT reenvía cookie, origen y CSRF tras comprobar administrador', async () => {
  const token = createCsrf().generate();
  const fetchImpl = jest.fn().mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '1', rol: 'administrador' } }) })
    .mockResolvedValueOnce({ status: 200, text: async () => '{"configuracion":{}}' });
  const app = express(); app.use(express.json());
  app.use('/api/pedidos', createPedidosProxy({ fetchImpl, origins: ['https://ejemplo.invalid'] }));
  const cookie = `bm_csrf=${token}`;
  const res = await request(app).put('/api/pedidos/configuracion').set('Cookie', cookie)
    .set('Origin', 'https://ejemplo.invalid').set('X-CSRF-Token', token).send({ motivo: 'actualización' });
  expect(res.status).toBe(200);
  expect(fetchImpl.mock.calls[1][1].headers).toMatchObject({ cookie, origin: 'https://ejemplo.invalid', 'x-csrf-token': token });
});
test('configuración Pedidos rechaza PUT sin CSRF y GET de cajero', async () => {
  const fetchImpl = jest.fn().mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '1', rol: 'administrador' } }) })
    .mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '2', rol: 'cajero' } }) });
  const app = express(); app.use(express.json()); app.use('/api/pedidos', createPedidosProxy({ fetchImpl }));
  expect((await request(app).put('/api/pedidos/configuracion').set('Cookie', 'bm_test=x').send({})).status).toBe(403);
  expect((await request(app).get('/api/pedidos/configuracion').set('Cookie', 'bm_test=x')).status).toBe(403);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
});
test.each(['pedidos', 'pagos'])('resumen de %s solo permite administrador y conserva cookie', async (service) => {
  const fetchImpl = jest.fn().mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '1', rol: 'administrador' } }) })
    .mockResolvedValueOnce({ status: 200, text: async () => '{}' })
    .mockResolvedValueOnce({ status: 200, json: async () => ({ usuario: { id: '2', rol: 'cajero' } }) });
  const app = express();
  app.use(`/api/${service}`, service === 'pedidos' ? createPedidosProxy({ fetchImpl }) : createPagosProxy({ fetchImpl, resumenEnabled: true, transferenciaEnabled: false }));
  expect((await request(app).get(`/api/${service}/resumen`).set('Cookie', 'bm_test=x')).status).toBe(200);
  expect(fetchImpl.mock.calls[1][1].headers.cookie).toBe('bm_test=x');
  expect((await request(app).get(`/api/${service}/resumen`).set('Cookie', 'bm_test=x')).status).toBe(403);
});
test('resumen pagos apagado no habilita transferencias', async () => {
  const app = express(); app.use('/api/pagos', createPagosProxy({ resumenEnabled: false, transferenciaEnabled: false }));
  expect((await request(app).get('/api/pagos/resumen')).status).toBe(503);
  expect((await request(app).post('/api/pagos/transferencia')).status).toBe(503);
});
test.each([
  ['get', '/api/admin/usuarios'], ['get', '/api/admin/usuarios/resumen'],
  ['post', '/api/admin/usuarios'], ['patch', '/api/admin/usuarios/2']
])('Gateway deniega repartidor en %s %s antes de Auth administrativo', async (method, path) => {
  const fetchImpl = jest.fn().mockResolvedValue({ status: 200, json: async () => ({ usuario: { id: '7', rol: 'repartidor' } }) });
  const app = express(); app.use(express.json()); app.use('/api/admin', createAdminProxy({ fetchImpl }));
  const response = await request(app)[method](path).set('Cookie', 'bm_test=x').send({});
  expect(response.status).toBe(403); expect(fetchImpl).toHaveBeenCalledTimes(1);
});
