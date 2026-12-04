'use strict';

const request = require('supertest');
const { createApp: gatewayApp } = require('../gateway/app');
const { createApp: pagosApp } = require('../pagos/app');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createAuthorization } = require('../catalogo/authorization');
const { createTransferencia } = require('../pagos/transferencia');

const pedidoId = '11111111-1111-4111-8111-111111111111';
const clave = '22222222-2222-4222-8222-222222222222';
const otra = '33333333-3333-4333-8333-333333333333';
const pagoId = '44444444-4444-4444-8444-444444444444';
const origin = 'https://frontend.example.test';
const csrf = 'a'.repeat(43);
const cookie = `bm_csrf=${csrf}; sesion=ficticia`;

function setup() {
  let role = 'cliente'; let intent = null; let guardOk = true;
  const pedidos = { retener: jest.fn(async (actor, id, key) => {
    if (!guardOk) throw new Error('dependencia no disponible');
    return { pedidoId: id, clienteId: actor.id, clave: key, metodoPago: 'transferencia',
      estado: 'retenido', reservaProtegida: true, totalCentavos: '470' };
  }) };
  const store = { preparar: jest.fn(async (input) => {
    if (intent && (intent.clave !== input.clave || intent.actorId !== input.actorId)) {
      throw Object.assign(new Error(), { code: 'CONFLICTO' });
    }
    if (!intent) intent = { ...input, id: pagoId, estado: 'preparado' };
    return intent;
  }) };
  let pagos;
  const fetchImpl = async (url, init) => {
    if (new URL(url).pathname === '/api/auth/session') return { status: 200, json: async () => ({ usuario: { id: '9', rol: role } }) };
    const r = await request(pagos)[init.method.toLowerCase()](new URL(url).pathname)
      .set(init.headers).send(init.body ? JSON.parse(init.body) : undefined);
    return { status: r.status, text: async () => r.text };
  };
  const authorize = createAuthorization({ fetchImpl, origins: [origin] });
  pagos = pagosApp({ transferencia: createTransferencia({ pedidos, store }), authorize });
  const proxy = createPagosProxy({ fetchImpl, origins: [origin], transferenciaEnabled: true });
  const gateway = gatewayApp(undefined, null, null, null, null, proxy);
  return { gateway, pedidos, store, setRole: (v) => { role = v; }, failGuard: () => { guardOk = false; } };
}
const post = (app, body) => request(app).post('/api/pagos/transferencia')
  .set('Cookie', cookie).set('Origin', origin).set('x-csrf-token', csrf).send(body);

test('inicio por Gateway usa importe de guardia y recupera el mismo intento', async () => {
  const f = setup();
  const [a, b] = await Promise.all([post(f.gateway, { pedidoId, clave }), post(f.gateway, { pedidoId, clave })]);
  expect(a.status).toBe(200); expect(b.status).toBe(200);
  expect(a.body.pago).toEqual({ id: pagoId, pedidoId, metodo: 'transferencia', estado: 'pendiente_comprobante', importeCentavos: 470 });
  expect(b.body.pago).toEqual(a.body.pago);
  expect(f.store.preparar.mock.calls.every(([input]) => input.importeCentavos === 470)).toBe(true);
  await post(f.gateway, { pedidoId, clave: otra }).expect(409);
});

test('valida entrada, rol y CSRF antes de crear un intento', async () => {
  const f = setup();
  await post(f.gateway, { pedidoId, clave, importeCentavos: 1 }).expect(400);
  f.setRole('administrador');
  await post(f.gateway, { pedidoId, clave }).expect(403);
  f.setRole('cliente');
  await request(f.gateway).post('/api/pagos/transferencia').set('Cookie', cookie).set('Origin', origin).send({ pedidoId, clave }).expect(403);
  expect(f.store.preparar).not.toHaveBeenCalled();
});

test('guardia ausente o no verificable no crea pago', async () => {
  const f = setup(); f.failGuard();
  expect((await post(f.gateway, { pedidoId, clave }).expect(503)).body.incierto).toBe(true);
  expect(f.store.preparar).not.toHaveBeenCalled();
  const service = createTransferencia({ pedidos: { retener: async () => ({ estado: 'retenido' }) }, store: f.store });
  await expect(service.crear({ id: '9', rol: 'cliente' }, { pedidoId, clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(f.store.preparar).not.toHaveBeenCalled();
});
