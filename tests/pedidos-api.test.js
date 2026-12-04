'use strict';

const request = require('supertest');
const { createApp } = require('../pedidos/app');
const { createAuthorization } = require('../catalogo/authorization');

const csrf = 'b'.repeat(43);
const cookie = `bm_access=example; bm_csrf=${csrf}`;
const orderId = '11111111-1111-4111-8111-111111111111';

function order(extra = {}) {
  return {
    id: orderId, clienteId: '7', estado: 'pendiente_confirmacion', modalidad: 'retiro', metodoPago: 'efectivo',
    direccion: null, subtotalCentavos: '160', descuentoCentavos: '0', tarifaCentavos: '0', totalCentavos: '160',
    creadoEn: '2026-01-01T00:00:00.000000Z',
    items: [{ productoId: '1', nombre: 'Arroz', cantidad: 1, precioCentavos: '160' }],
    reserva: { reservaId: '22222222-2222-4222-8222-222222222222', estado: 'reservado' },
    historial: [{ actorId: '7', accion: 'preparar_reserva', motivo: 'solicitud_cliente', ocurridoEn: 'x' }],
    ...extra
  };
}

function setup(role = 'cliente') {
  const authorize = createAuthorization({ origins: ['http://localhost:3000'], fetchImpl: async () => ({
    status: 200, json: async () => ({ usuario: { id: '7', rol: role } })
  }) });
  const orders = {
    comprar: jest.fn(async () => ({ order: order(), repetido: false })),
    listar: jest.fn(async () => [{ id: orderId, estado: 'pendiente_confirmacion' }]),
    ver: jest.fn(async () => order()),
    avanzar: jest.fn(async (actor, id, action) => ({ order: order({ estado: action === 'cancelar' ? 'cancelado' : 'confirmado' }), releasePending: false, consumePending: false })),
    reconciliar: jest.fn(async () => ({ order: order(), accion: 'reservar' })),
    cupon: jest.fn(async () => ({ codigo: 'PROMO', porcentaje: 5, subtotalCentavos: '10', descuentoCentavos: '1', totalCentavos: '9', items: [] }))
  };
  const app = createApp({ repository: { list: async () => [] }, catalog: async () => null, orders, authorize });
  return { app, orders };
}
const write = (app, method, path) => request(app)[method](path).set('Cookie', cookie)
  .set('Origin', 'http://localhost:3000').set('x-csrf-token', csrf);

test('confirmar pedido exige sesión, CSRF y cuerpo exacto', async () => {
  const { app, orders } = setup();
  expect((await request(app).post('/api/pedidos').send({})).status).toBe(401);
  expect((await request(app).post('/api/pedidos').set('Cookie', cookie).send({})).status).toBe(403);
  const body = { clave: '33333333-3333-4333-8333-333333333333', modalidad: 'retiro',
    direccion: null, metodoPago: 'efectivo', cupon: null };
  expect((await write(app, 'post', '/api/pedidos').send({ ...body, total: '1' })).status).toBe(400);
  expect((await write(app, 'post', '/api/pedidos').send({ ...body, modalidad: 'domicilio' })).status).toBe(400);
  const ok = await write(app, 'post', '/api/pedidos').send(body);
  expect(ok.status).toBe(201);
  expect(ok.body.pedido.id).toBe(orderId);
  expect(orders.comprar).toHaveBeenCalledWith({ id: '7', rol: 'cliente' }, body);
});

test('la vista de cliente oculta identidad interna y la de personal la conserva', async () => {
  const { app } = setup();
  const body = { clave: '33333333-3333-4333-8333-333333333333', modalidad: 'retiro',
    direccion: null, metodoPago: 'efectivo', cupon: null };
  const cliente = await write(app, 'post', '/api/pedidos').send(body);
  expect(cliente.body.pedido.clienteId).toBeUndefined();
  expect(cliente.body.pedido.reserva).toBeUndefined();
  expect(cliente.body.pedido.historial[0].actorId).toBeUndefined();
  expect(cliente.body.pedido.cobroProtegido).toBeUndefined();
  const staff = setup('administrador');
  const visto = await request(staff.app).get(`/api/pedidos/${orderId}`).set('Cookie', cookie);
  expect(visto.status).toBe(200);
  expect(visto.body.pedido.clienteId).toBe('7');
  expect(visto.body.pedido.reserva.estado).toBe('reservado');
});

test('un resultado incierto responde 202 y no declara éxito', async () => {
  const { app, orders } = setup();
  orders.comprar.mockResolvedValue({ order: order(), repetido: false, uncertain: true });
  const body = { clave: '33333333-3333-4333-8333-333333333333', modalidad: 'retiro',
    direccion: null, metodoPago: 'efectivo', cupon: null };
  const response = await write(app, 'post', '/api/pedidos').send(body);
  expect(response.status).toBe(202);
  expect(response.body.estado).toBe('pendiente_reconciliacion');
});

test('cajero consulta pedidos de retiro pero no reconcilia ni transiciona como cliente', async () => {
  const { app, orders } = setup('cajero');
  expect((await request(app).get('/api/pedidos').set('Cookie', cookie)).status).toBe(200);
  expect(orders.listar).toHaveBeenCalledWith({ id: '7', rol: 'cajero' });
  expect((await write(app, 'post', `/api/pedidos/${orderId}/reconciliar`).send({ motivo: 'x' })).status).toBe(403);
  expect((await write(app, 'post', `/api/pedidos/${orderId}/cancelar`).send({})).status).toBe(403);
});

test('transiciones de personal validan acción y motivo', async () => {
  const { app, orders } = setup('administrador');
  expect((await write(app, 'post', `/api/pedidos/${orderId}/estado`).send({ accion: 'pagar', motivo: 'x' })).status).toBe(400);
  expect((await write(app, 'post', `/api/pedidos/${orderId}/estado`).send({ accion: 'confirmar' })).status).toBe(400);
  const ok = await write(app, 'post', `/api/pedidos/${orderId}/estado`).send({ accion: 'confirmar', motivo: 'recibido' });
  expect(ok.status).toBe(200);
  expect(orders.avanzar).toHaveBeenCalledWith({ id: '7', rol: 'administrador' }, orderId, 'confirmar', 'recibido');
});

test('cupón solo entrega vista previa del servidor', async () => {
  const { app, orders } = setup();
  expect((await write(app, 'post', '/api/pedidos/carrito/cupon').send({ codigo: 'PROMO', descuento: '99' })).status).toBe(400);
  const ok = await write(app, 'post', '/api/pedidos/carrito/cupon').send({ codigo: 'PROMO' });
  expect(ok.status).toBe(200);
  expect(ok.body.descuentoCentavos).toBe('1');
  expect(orders.cupon).toHaveBeenCalledWith({ id: '7', rol: 'cliente' }, 'PROMO');
});

test('los errores del servicio no filtran detalles y respetan el estado HTTP', async () => {
  const { app, orders } = setup();
  orders.ver.mockRejectedValue(Object.assign(new Error('privado'), { code: 'DENEGADO' }));
  const response = await request(app).get(`/api/pedidos/${orderId}`).set('Cookie', cookie);
  expect(response.status).toBe(403);
  expect(response.body.error).toBe('Acceso denegado');
  expect(JSON.stringify(response.body)).not.toContain('privado');
});

test('cancelación bloqueada por cobro devuelve mensaje específico y señal a la interfaz', async () => {
  const { app, orders } = setup('administrador');
  orders.avanzar.mockRejectedValueOnce(Object.assign(new Error('privado'), { code: 'CANCELACION_BLOQUEADA' }));
  const blocked = await write(app, 'post', `/api/pedidos/${orderId}/cancelar`).send({ motivo: 'solicitud' });
  expect(blocked.status).toBe(409);
  expect(blocked.body.codigo).toBe('CANCELACION_BLOQUEADA');
  expect(blocked.body.error).toMatch(/cobro registrado/);
  expect(JSON.stringify(blocked.body)).not.toContain('privado');
  orders.ver.mockResolvedValueOnce(order({ cobroIntentoId: '22222222-2222-4222-8222-222222222222', cobroEstado: 'pagado' }));
  const seen = await request(app).get(`/api/pedidos/${orderId}`).set('Cookie', cookie);
  expect(seen.status).toBe(200);
  expect(seen.body.pedido.cobroProtegido).toBe(true);
});
