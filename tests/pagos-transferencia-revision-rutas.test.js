'use strict';

const request = require('supertest');
const { createApp: gatewayApp } = require('../gateway/app');
const { createApp: pagosApp } = require('../pagos/app');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createAuthorization } = require('../catalogo/authorization');

const id = '44444444-4444-4444-8444-444444444444';
const origin = 'https://frontend.example.test';
const csrf = 'a'.repeat(43);
const cookie = `bm_csrf=${csrf}; sesion=ficticia`;

function setup(enabled = true, implementation = true) {
  let role = 'administrador';
  const transferencia = { crear: jest.fn() };
  if (implementation) {
    transferencia.pendientes = jest.fn(async () => []);
    transferencia.revisar = jest.fn(async () => ({ estado: 'rechazado' }));
  }
  let pagos;
  const fetchImpl = async (url, init) => {
    if (new URL(url).pathname === '/api/auth/session') return { status: 200, json: async () => ({ usuario: { id: '9', rol: role } }) };
    const r = await request(pagos)[init.method.toLowerCase()](new URL(url).pathname)
      .set(init.headers).send(init.body ? JSON.parse(init.body) : undefined);
    return { status: r.status, text: async () => r.text };
  };
  pagos = pagosApp({ transferencia, authorize: createAuthorization({ fetchImpl, origins: [origin] }) });
  const proxy = createPagosProxy({ fetchImpl, origins: [origin], transferenciaEnabled: enabled });
  return { gateway: gatewayApp(undefined, null, null, null, null, proxy), transferencia, role: (v) => { role = v; } };
}
function revision(app, body) {
  return request(app).post(`/api/pagos/transferencia/${id}/revision`)
    .set('Cookie', cookie).set('Origin', origin).set('x-csrf-token', csrf).send(body);
}

test('solo administrador autorizado consulta y revisa; se valida el cuerpo', async () => {
  const f = setup();
  await request(f.gateway).get('/api/pagos/transferencias/pendientes').set('Cookie', cookie).expect(200);
  await revision(f.gateway, { decision: 'rechazar', motivo: 'ilegible' }).expect(200);
  await revision(f.gateway, { decision: 'otro', motivo: 'x' }).expect(400);
  f.role('cliente');
  await request(f.gateway).get('/api/pagos/transferencias/pendientes').set('Cookie', cookie).expect(403);
  await revision(f.gateway, { decision: 'aprobar', motivo: 'verificado' }).expect(403);
  expect(f.transferencia.revisar).toHaveBeenCalledTimes(1);
});

test('flag apagado o ausencia de implementación mantienen cerrado', async () => {
  const off = setup(false);
  await revision(off.gateway, { decision: 'rechazar', motivo: 'ilegible' }).expect(503);
  const missing = setup(true, false);
  await revision(missing.gateway, { decision: 'rechazar', motivo: 'ilegible' }).expect(503);
});

test('fallos del puerto no afirman la revisión y CSRF es obligatorio', async () => {
  const f = setup();
  f.transferencia.revisar.mockRejectedValue(new Error('fallo'));
  const result = await revision(f.gateway, { decision: 'aprobar', motivo: 'verificado' }).expect(503);
  expect(result.body.incierto).toBe(true);
  await request(f.gateway).post(`/api/pagos/transferencia/${id}/revision`)
    .set('Cookie', cookie).set('Origin', origin).send({ decision: 'aprobar', motivo: 'verificado' }).expect(403);
  expect(f.transferencia.revisar).toHaveBeenCalledTimes(1);
});
