'use strict';

const request = require('supertest');
const { createApp: createPedidosApp } = require('../pedidos/app');
const { createAuthorization } = require('../catalogo/authorization');
const { createApp: createAuthApp } = require('../autenticacion/app');
const { createApp: createGatewayApp } = require('../gateway/app');
const { createAuthInternoProxy } = require('../gateway/auth-interno-proxy');
const { createNotificacionesInternoProxy } = require('../gateway/notificaciones-proxy');

const orderId = '11111111-1111-4111-8111-111111111111';
const csrf = 'b'.repeat(43);
const cookie = `bm_access=example; bm_csrf=${csrf}`;

function order(extra = {}) {
  return {
    id: orderId, clienteId: '7', estado: 'confirmado', modalidad: 'domicilio', metodoPago: 'efectivo',
    direccion: 'Calle 1', subtotalCentavos: '160', descuentoCentavos: '0', tarifaCentavos: '150',
    totalCentavos: '310', creadoEn: '2026-01-01T00:00:00.000000Z',
    items: [{ productoId: '1', nombre: 'Arroz', cantidad: 1, precioCentavos: '160' }],
    reserva: { reservaId: '22222222-2222-4222-8222-222222222222', estado: 'confirmado' },
    historial: [], repartidorId: '5', asignaciones: [{ repartidorId: '5', asignadoPor: '1', motivo: 'inicial', ocurridoEn: 'x' }],
    ...extra
  };
}

function pedidosSetup(role = 'administrador', options = {}) {
  const authorize = createAuthorization({ origins: ['http://localhost:3000'], fetchImpl: async () => ({
    status: 200, json: async () => ({ usuario: { id: '7', rol: role } })
  }) });
  const orders = {
    listar: jest.fn(async () => [{ id: orderId, estado: 'confirmado', repartidorId: '5' }]),
    ver: jest.fn(async () => order()),
    asignar: jest.fn(async () => ({ pedidoId: orderId, repartidorId: '5', anterior: null, repetido: false })),
    avanzar: jest.fn(async () => ({ order: order({ estado: 'en_reparto' }), consumePending: false }))
  };
  const app = createPedidosApp({ repository: { list: async () => [] }, catalog: async () => null,
    orders, authorize, repartidorRf11: options.repartidorRf11 !== false });
  return { app, orders };
}

function write(app, method, path) {
  return request(app)[method](path).set('Cookie', cookie).set('Origin', 'http://localhost:3000').set('x-csrf-token', csrf);
}

describe('RF-11 HTTP en Pedidos', () => {
  test('el administrador asigna y la vista conserva repartidor e historial', async () => {
    const { app, orders } = pedidosSetup();
    const result = await write(app, 'post', `/api/pedidos/${orderId}/repartidor`).send({ repartidorId: '5', motivo: 'asignacion_inicial' });
    expect(result.status).toBe(200);
    expect(orders.asignar).toHaveBeenCalledWith({ id: '7', rol: 'administrador' }, orderId, '5', 'asignacion_inicial');

    const detail = await request(app).get(`/api/pedidos/${orderId}`).set('Cookie', cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.pedido.repartidorId).toBe('5');
    expect(detail.body.pedido.asignaciones).toHaveLength(1);
  });

  test('rechaza cuerpos inválidos y roles ajenos', async () => {
    const { app } = pedidosSetup();
    expect((await write(app, 'post', `/api/pedidos/${orderId}/repartidor`).send({ repartidorId: '5' })).status).toBe(400);
    expect((await write(app, 'post', `/api/pedidos/${orderId}/repartidor`).send({ repartidorId: '0', motivo: 'x' })).status).toBe(400);
    const ajeno = pedidosSetup('repartidor').app;
    expect((await write(ajeno, 'post', `/api/pedidos/${orderId}/repartidor`).send({ repartidorId: '5', motivo: 'x' })).status).toBe(403);
  });

  test('sin RF-11 la asignación responde 503', async () => {
    const { app } = pedidosSetup('administrador', { repartidorRf11: false });
    expect((await write(app, 'post', `/api/pedidos/${orderId}/repartidor`).send({ repartidorId: '5', motivo: 'x' })).status).toBe(503);
  });

  test('el repartidor consulta su lista y reporta estado', async () => {
    const { app, orders } = pedidosSetup('repartidor');
    expect((await request(app).get('/api/pedidos').set('Cookie', cookie)).status).toBe(200);
    expect(orders.listar).toHaveBeenCalledWith({ id: '7', rol: 'repartidor' });
    const result = await write(app, 'post', `/api/pedidos/${orderId}/estado`).send({ accion: 'reparto', motivo: 'salida' });
    expect(result.status).toBe(200);
    expect(orders.avanzar).toHaveBeenCalledWith({ id: '7', rol: 'repartidor' }, orderId, 'reparto', 'salida');
  });
});

describe('RF-11 puerta interna de Auth', () => {
  test('devuelve habilitado solo con credencial de servicio y cuenta repartidora', async () => {
    const interno = {
      serviceAuth: { middleware: (req, res, next) => { if (req.get('x-service-token') !== 'v') return res.status(401).json({ error: 'No autorizado' }); return next(); } },
      repartidores: { habilitado: async (id) => (id === '5' ? { status: 200, body: { habilitado: true } } : { status: 404, body: { error: 'No encontrado' } }) }
    };
    const app = createAuthApp(undefined, null, undefined, createAuthorization({ origins: [] }), interno);
    expect((await request(app).get('/api/auth/interno/repartidores/5')).status).toBe(401);
    const ok = await request(app).get('/api/auth/interno/repartidores/5').set('x-service-token', 'v');
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ habilitado: true });
    expect((await request(app).get('/api/auth/interno/repartidores/9').set('x-service-token', 'v')).status).toBe(404);
  });

  test('el Gateway reenvía solo la ruta exacta y valida el HMAC', async () => {
    const fetchImpl = jest.fn(async () => ({ status: 200, text: async () => '{"habilitado":true}' }));
    const proxy = createAuthInternoProxy({ serviceAuth: { valid: (token) => token === 'firma' }, fetchImpl });
    const app = createGatewayApp(undefined, null, null, null, null, null, null, null, null, null, proxy);
    expect((await request(app).get('/api/interno/auth/repartidores/5')).status).toBe(401);
    expect((await request(app).get('/api/interno/auth/repartidores/5').set('x-service-token', 'firma')).status).toBe(200);
    expect((await request(app).get('/api/interno/auth/usuarios/5').set('x-service-token', 'firma')).status).toBe(503);
  });

  test('el Gateway reenvía el evento de notificación con HMAC', async () => {
    const fetchImpl = jest.fn(async () => ({ status: 201, text: async () => '{"resultado":{"notificaciones":[]}}' }));
    const proxy = createNotificacionesInternoProxy({ serviceAuth: { valid: (token) => token === 'firma' }, fetchImpl });
    const app = createGatewayApp(undefined, null, null, null, null, null, null, null, null, null, null, null, proxy);
    expect((await request(app).post('/api/interno/notificaciones/eventos').send({ evento: 'pedido_confirmado' })).status).toBe(401);
    const ok = await request(app).post('/api/interno/notificaciones/eventos').set('x-service-token', 'firma')
      .send({ evento: 'pedido_confirmado', pedidoId: orderId, clienteId: '7' });
    expect(ok.status).toBe(201);
    expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:4005/api/notificaciones/interno/eventos', expect.objectContaining({ method: 'POST' }));
  });
});
