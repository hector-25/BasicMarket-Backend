'use strict';

const request = require('supertest');
const { createApp } = require('./app');
const { createCotizacionPresencial } = require('./venta-presencial-cotizacion');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createApp: createGateway } = require('../gateway/app');

const actor = { id: '7', rol: 'cajero' };
const product = { id: '1', nombre: 'Arroz', activo: true, stockDisponible: 3, precio: '2.30' };
const body = { items: [{ productoId: '1', cantidad: 2 }] };
const auth = (rol) => () => (req, res, next) => { req.catalogoActor = { id: '7', rol }; return rol === 'cajero' ? next() : res.sendStatus(403); };

describe('cotización presencial aislada', () => {
  test('calcula con precio del catálogo en centavos sin reservar', async () => {
    const catalog = jest.fn(async () => product);
    const quote = createCotizacionPresencial({ catalog });
    expect(await quote(actor, body)).toEqual({ items: [{ productoId: '1', nombre: 'Arroz', cantidad: 2, precioUnitarioCentavos: '230', subtotalCentavos: '460' }], totalCentavos: '460' });
    expect(catalog).toHaveBeenCalledTimes(1);
  });
  test.each([
    { items: [] }, { items: [{ productoId: '1', cantidad: 0 }] },
    { items: [{ productoId: '1', cantidad: 1, precio: '0' }] },
    { items: [{ productoId: '1', cantidad: 1 }, { productoId: '1', cantidad: 1 }] }
  ])('rechaza entrada inválida antes de consultar', async (input) => {
    const catalog = jest.fn();
    await expect(createCotizacionPresencial({ catalog })(actor, input)).rejects.toMatchObject({ code: 'INVALIDO' });
    expect(catalog).not.toHaveBeenCalled();
  });
  test('rechaza falta de stock y fallos del catálogo', async () => {
    await expect(createCotizacionPresencial({ catalog: async () => ({ ...product, stockDisponible: 1 }) })(actor, body)).rejects.toMatchObject({ code: 'STOCK' });
    await expect(createCotizacionPresencial({ catalog: async () => { throw new Error('timeout'); } })(actor, body)).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  });
  test('ruta no conectada permanece cerrada', async () => {
    const response = await request(createApp()).post('/api/pedidos/ventas-presenciales/cotizacion').send(body);
    expect(response.status).toBe(503);
  });
  test('ruta inyectada respeta rol y no expone fallos', async () => {
    const cotizacionPresencial = createCotizacionPresencial({ catalog: async () => product });
    const denied = await request(createApp({ authorize: auth('cliente'), cotizacionPresencial })).post('/api/pedidos/ventas-presenciales/cotizacion').send(body);
    expect(denied.status).toBe(403);
    const ok = await request(createApp({ authorize: auth('cajero'), cotizacionPresencial })).post('/api/pedidos/ventas-presenciales/cotizacion').send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.cotizacion.totalCentavos).toBe('460');
    expect(ok.headers['cache-control']).toBe('no-store');
  });
  test('Gateway enruta únicamente con flag, sesión cajero y CSRF', async () => {
    const fetchImpl = jest.fn(async (url) => url.endsWith('/api/auth/session') ?
      { status: 200, json: async () => ({ usuario: actor }) } :
      { status: 200, text: async () => JSON.stringify({ cotizacion: { items: [], totalCentavos: '0' } }) });
    const proxy = createPedidosProxy({ cajaRf09Enabled: true, origins: ['http://localhost:3000'], fetchImpl });
    const app = createGateway(undefined, null, null, proxy);
    const token = 'a'.repeat(43);
    const send = () => request(app).post('/api/pedidos/ventas-presenciales/cotizacion').set('Cookie', `sesion=ficticia; bm_csrf=${token}`).set('Origin', 'http://localhost:3000').send(body);
    expect((await send()).status).toBe(403);
    expect((await send().set('x-csrf-token', token)).status).toBe(200);
  });
});
