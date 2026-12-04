'use strict';
const request = require('supertest');
const { createApp: gatewayApp } = require('../gateway/app');
const { createApp: pagosApp } = require('../pagos/app');
const { createApp: pedidosApp } = require('../pedidos/app');
const { createAuthorization } = require('../catalogo/authorization');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createPagosInternoProxy } = require('../gateway/pagos-interno-proxy');
const { createPedidosCobroClient } = require('../pagos/pedidos-client');
const { createServiceAuth } = require('../interno/servicio');
const { createCobroInterno } = require('../pedidos/cobro-interno');
const { createEfectivo } = require('../pagos/efectivo');

const id = '11111111-1111-4111-8111-111111111111';
const clave = '22222222-2222-4222-8222-222222222222';
const otra = '33333333-3333-4333-8333-333333333333';
const reservaId = '44444444-4444-4444-8444-444444444444';
const pagoId = '55555555-5555-4555-8555-555555555555';
const key = 'f'.repeat(48);
const csrf = 'a'.repeat(43);
const cookie = `bm_csrf=${csrf}; sesion=ficticia`;
const origin = 'https://frontend.example.test';
function err(code) { return Object.assign(new Error(), { code }); }

function setup() {
  let barrier = null; let stored = null; let role = 'administrador'; let syncFailure = false;
  let gateway, payments, orders;
  const order = { id, clienteId: '9', reserva: { reservaId, estado: 'confirmado' } };
  const core = {
    readOrder: async () => order,
    readPaymentInfo: async () => ({ id, clienteId: '9', metodoPago: 'efectivo', totalCentavos: '470', cobroEstado: barrier ? barrier.estado : null,
      cobroIntentoId: barrier ? barrier.clave : null, cobroActorId: barrier ? barrier.actor : null }),
    barreraPago: async (actor, oid, attempt, action) => {
      if (actor.rol !== 'administrador') throw err('DENEGADO');
      if (barrier && (barrier.clave !== attempt || barrier.actor !== actor.id)) throw err('CONFLICTO');
      if (!barrier) barrier = { clave: attempt, actor: actor.id, estado: 'retenido' };
      if (action === 'registrar') { if (syncFailure) throw err('INCIERTO'); barrier.estado = 'pagado'; }
      return { estado: barrier.estado, totalCentavos: '470' };
    }
  };
  const guardia = { proteger: jest.fn(async () => ({ id: reservaId, estado: 'confirmada', protegida: true })) };
  const cobro = createCobroInterno({ core, guardia, comprobarEsquema: async () => true });
  const authPedidos = createServiceAuth({ key, service: 'pagos' });
  orders = pedidosApp({ cobroInterno: cobro, pagosAuth: authPedidos });
  const store = {
    preparar: jest.fn(async (input) => {
      if (stored && (stored.clave !== input.clave || stored.pedidoId !== input.pedidoId)) throw err('CONFLICTO');
      if (!stored) stored = { id: pagoId, pedidoId: input.pedidoId, clave: input.clave, actorId: input.actorId, metodo: 'efectivo', estado: 'preparado', importeCentavos: input.importeCentavos };
      return stored;
    }),
    confirmar: jest.fn(async () => { stored.estado = 'pagado'; return stored; }),
    porPedido: async () => stored
  };
  const asResponse = async (app, url, init) => {
    let q = request(app)[init.method.toLowerCase()](new URL(url).pathname);
    for (const [name, value] of Object.entries(init.headers || {})) q = q.set(name, value);
    if (init.body) q = q.send(JSON.parse(init.body));
    const r = await q;
    return { status: r.status, text: async () => r.text, json: async () => r.body };
  };
  const fetchImpl = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/api/auth/session') return { status: 200, json: async () => ({ usuario: { id: role === 'cliente' ? '9' : '2', rol: role } }) };
    if (url.includes(':4003/')) return asResponse(orders, url, init);
    if (url.includes(':4004/')) return asResponse(payments, url, init);
    if (url.includes(':4000/')) return asResponse(gateway, url, init);
    throw new Error('unexpected');
  };
  const serviceAuth = createServiceAuth({ key, service: 'pagos' });
  const pedidos = createPedidosCobroClient({ fetchImpl, serviceAuth });
  const efectivo = createEfectivo({ pedidos, store });
  const authorize = createAuthorization({ fetchImpl, origins: [origin] });
  payments = pagosApp({ efectivo, authorize });
  const publicProxy = createPagosProxy({ fetchImpl, origins: [origin] });
  const internalProxy = createPagosInternoProxy({ fetchImpl, serviceAuth });
  gateway = gatewayApp(undefined, null, null, null, null, publicProxy, internalProxy);
  return { gateway, orders, guardia, store, setRole: (v) => { role = v; }, setSyncFailure: (v) => { syncFailure = v; } };
}
const post = (app, body) => request(app).post('/api/pagos/efectivo').set('Cookie', cookie).set('Origin', origin).set('x-csrf-token', csrf).send(body);
const get = (app) => request(app).get(`/api/pagos/pedido/${id}`).set('Cookie', cookie);

test('Gateway, sesión, HMAC y servicios sincronizan sin aceptar importes y reintentan', async () => {
  const f = setup();
  await post(f.gateway, { pedidoId: id, clave, importeCentavos: 1 }).expect(400);
  const a = await post(f.gateway, { pedidoId: id, clave }).expect(200);
  expect(a.body.pago).toEqual({ id: pagoId, pedidoId: id, metodo: 'efectivo', estado: 'pagado', importeCentavos: 470 });
  await post(f.gateway, { pedidoId: id, clave }).expect(200);
  await post(f.gateway, { pedidoId: id, clave: otra }).expect(409);
  expect(f.guardia.proteger).toHaveBeenCalled();
  f.setRole('cliente');
  expect((await get(f.gateway).expect(200)).body.pago.estado).toBe('pagado');
  await post(f.gateway, { pedidoId: id, clave }).expect(403);
});

test('misma clave reutiliza el único pago y otra clave sobre un pedido pagado no crea otro cobro', async () => {
  const f = setup();
  const first = await post(f.gateway, { pedidoId: id, clave }).expect(200);
  const preparados = f.store.preparar.mock.calls.length;
  const second = await post(f.gateway, { pedidoId: id, clave }).expect(200);
  expect(second.body.pago).toEqual(first.body.pago);
  // El reintento vuelve a preparar el mismo intento; no genera otro pago.
  expect(f.store.preparar.mock.calls.length).toBe(preparados + 1);
  expect(f.store.confirmar.mock.calls.every(([input]) => input.id === pagoId)).toBe(true);
  const antesDeOtra = f.store.preparar.mock.calls.length;
  await post(f.gateway, { pedidoId: id, clave: otra }).expect(409);
  expect(f.store.preparar.mock.calls.length).toBe(antesDeOtra);
  expect(f.store.preparar.mock.calls.some(([input]) => input.clave === otra)).toBe(false);
  expect(await f.store.porPedido(id)).toMatchObject({ id: pagoId, estado: 'pagado' });
});

test('fallo de sincronización conserva incertidumbre y el reintento usa la misma clave', async () => {
  const f = setup(); f.setSyncFailure(true);
  expect((await post(f.gateway, { pedidoId: id, clave }).expect(503)).body.incierto).toBe(true);
  expect((await get(f.gateway).expect(200)).body.pago.estado).toBe('incierto');
  f.setSyncFailure(false);
  expect((await post(f.gateway, { pedidoId: id, clave }).expect(200)).body.pago.estado).toBe('pagado');
  expect(f.store.preparar).toHaveBeenCalledTimes(2);
  expect(f.store.confirmar).toHaveBeenCalledTimes(2);
  expect(f.store.confirmar.mock.calls[0][0].id).toBe(f.store.confirmar.mock.calls[1][0].id);
});

test('fallo de guardia conserva barrera; GET no declara ausencia y otra clave entra en conflicto', async () => {
  const f = setup();
  f.guardia.proteger.mockRejectedValueOnce(err('INCIERTO'));
  await post(f.gateway, { pedidoId: id, clave }).expect(503);
  await get(f.gateway).expect(503);
  expect(f.store.preparar).not.toHaveBeenCalled();
  await post(f.gateway, { pedidoId: id, clave: otra }).expect(409);
  await post(f.gateway, { pedidoId: id, clave }).expect(200);
});

test('origen o CSRF incorrecto y cajero quedan bloqueados antes del cobro', async () => {
  const f = setup();
  await request(f.gateway).post('/api/pagos/efectivo').set('Cookie', cookie).set('Origin', 'https://otro.example.test').set('x-csrf-token', csrf).send({ pedidoId: id, clave }).expect(403);
  await request(f.gateway).post('/api/pagos/efectivo').set('Cookie', cookie).set('Origin', origin).set('x-csrf-token', 'incorrecto').send({ pedidoId: id, clave }).expect(403);
  f.setRole('cajero');
  await post(f.gateway, { pedidoId: id, clave }).expect(403);
  expect(f.store.preparar).not.toHaveBeenCalled();
});

test('ausencia es explícita y una petición interna sin credencial no llega al núcleo', async () => {
  const f = setup();
  expect((await get(f.gateway).expect(404)).body.codigo).toBe('PAGO_NO_EXISTE');
  await request(f.orders).post(`/api/pedidos/interno/cobro/${id}/retener`).send({ actor: { id: '2', rol: 'administrador' }, clave }).expect(401);
});

test.each([
  { importeCentavos: 471 }, { clave: otra }, { actorId: '7' }, { metodo: 'tarjeta' }, { pedidoId: otra }
])('consulta falla cerrada si pago y barrera no coinciden: %j', async (change) => {
  const order = { id, clienteId: '9', metodoPago: 'efectivo', totalCentavos: '470', cobroEstado: 'pagado', cobroIntentoId: clave, cobroActorId: '2' };
  const payment = { id: pagoId, pedidoId: id, metodo: 'efectivo', estado: 'pagado', importeCentavos: 470, clave, actorId: '2', ...change };
  const service = createEfectivo({ pedidos: { retener() {}, registrar() {}, ver: async () => order },
    store: { preparar() {}, confirmar() {}, porPedido: async () => payment } });
  await expect(service.consultar({ id: '9', rol: 'cliente' }, id)).rejects.toMatchObject({ code: 'INCIERTO' });
});

test('reanuda un intento incierto con la misma clave sin crear otro cobro', async () => {
  const store = {
    preparar: jest.fn(async () => ({ id: pagoId, estado: 'preparado' })),
    confirmar: jest.fn(async () => ({ id: pagoId, estado: 'pagado' })),
    porPedido: async () => null
  };
  const pedidos = {
    retener: jest.fn(async () => ({ estado: 'incierto', totalCentavos: '470' })),
    registrar: jest.fn(async () => ({ estado: 'pagado' })),
    ver: async () => null
  };
  const service = createEfectivo({ pedidos, store });
  expect(await service.cobrar({ id: '2', rol: 'administrador' }, { pedidoId: id, clave }))
    .toEqual({ id: pagoId, pedidoId: id, metodo: 'efectivo', estado: 'pagado', importeCentavos: 470 });
  expect(store.preparar).toHaveBeenCalledWith(expect.objectContaining({ clave, pedidoId: id, importeCentavos: 470 }));
});
test('un estado de barrera desconocido no inicia cobro', async () => {
  const store = { preparar: jest.fn(), confirmar: jest.fn(), porPedido: jest.fn() };
  const pedidos = { retener: async () => ({ estado: 'otro', totalCentavos: '470' }), registrar: jest.fn(), ver: jest.fn() };
  const service = createEfectivo({ pedidos, store });
  await expect(service.cobrar({ id: '2', rol: 'administrador' }, { pedidoId: id, clave }))
    .rejects.toMatchObject({ code: 'INCIERTO' });
  expect(store.preparar).not.toHaveBeenCalled();
});
test('sin intento local pero con barrera no existe respuesta de ausencia', async () => {
  const service = createEfectivo({ pedidos: { retener() {}, registrar() {}, ver: async () => ({ id, clienteId: '9', metodoPago: 'efectivo', totalCentavos: '470', cobroEstado: 'retenido', cobroIntentoId: clave, cobroActorId: '2' }) },
    store: { preparar() {}, confirmar() {}, porPedido: async () => null } });
  await expect(service.consultar({ id: '9', rol: 'cliente' }, id)).rejects.toMatchObject({ code: 'INCIERTO' });
});
