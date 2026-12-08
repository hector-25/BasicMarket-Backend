'use strict';
const request = require('supertest');
const { createApp } = require('./app');
const { createOrquestadorVentaPresencial } = require('./orquestador-venta-presencial');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createApp: createGateway } = require('../gateway/app');
const clave = '22222222-2222-4222-8222-222222222222';
const id = '11111111-1111-4111-8111-111111111111';
const body = { clave, cajaId: id, items: [{ productoId: '1', cantidad: 2 }], totalEsperadoCentavos: '460', efectivoRecibidoCentavos: '500' };
const auth = (rol) => () => (req, res, next) => { req.catalogoActor = { id: '7', rol }; return rol === 'cajero' ? next() : res.sendStatus(403); };
function setup() {
  const v = { id, clave, cajaId: id, actorId: '7', items: body.items, totalEsperadoCentavos: '460', totalCentavos: '460', efectivoRecibidoCentavos: '500', fase: 'preparada' };
  const pago = { clave, reservaId: clave, ventaId: id, cajaId: id, cajeroId: '7', importeCentavos: '460', estado: 'pagado' };
  const store = { obtener: async () => ({ ...v }), registrarReserva: async () => { v.fase = 'reservada'; }, retenerCobro: async () => { v.fase = 'cobro_retenido'; }, registrarPago: async () => { v.fase = 'pagada'; }, completar: async () => { v.fase = 'completada'; v.resultado = { venta: { id, estado: 'completada' } }; return v.resultado; } };
  const reservas = { crear: jest.fn(async () => ({ id: clave, estado: 'reservada', totalCentavos: '460' })) };
  const catalogo = { proteger: jest.fn(async () => ({ kind: 'ok' })), consultar: jest.fn(async () => ({ kind: 'ok', reserva: { id: clave, estado: 'reservada', protegida: true } })), consumir: jest.fn(async () => ({ kind: 'ok', reserva: { id: clave, estado: 'consumida' } })) };
  const pagos = { cobrar: jest.fn(async () => ({ kind: 'ok', pago })), consultar: jest.fn(async () => ({ kind: 'ok', pago })) };
  const service = createOrquestadorVentaPresencial({ preparar: async () => {}, store, reservas, catalogo, pagos });
  return { service, pagos, catalogo };
}
test('venta HTTP simulada verifica tres efectos y reintenta misma clave sin duplicar', async () => {
  const { service, pagos, catalogo } = setup(); const app = createApp({ authorize: auth('cajero'), ventaPresencial: service });
  expect((await request(app).post('/api/pedidos/ventas-presenciales').send(body)).body.venta.estado).toBe('completada');
  expect((await request(app).post('/api/pedidos/ventas-presenciales').send(body)).body.venta.estado).toBe('completada');
  expect(pagos.cobrar).toHaveBeenCalledTimes(1); expect(catalogo.consumir).toHaveBeenCalledTimes(1);
});
test('roles no autorizados y dependencia fallida no emiten éxito', async () => {
  const { service, pagos, catalogo } = setup();
  await request(createApp({ authorize: auth('cliente'), ventaPresencial: service })).post('/api/pedidos/ventas-presenciales').send(body).expect(403);
  pagos.cobrar.mockResolvedValue({ kind: 'unknown' }); pagos.consultar.mockResolvedValue({ kind: 'unknown' });
  await request(createApp({ authorize: auth('cajero'), ventaPresencial: service })).post('/api/pedidos/ventas-presenciales').send(body).expect(503);
  expect(catalogo.consumir).not.toHaveBeenCalled();
  await request(createApp()).post('/api/pedidos/ventas-presenciales').send(body).expect(503);
});
test('Gateway requiere rol y CSRF y marca timeout como incierto', async () => {
  const fetchImpl = jest.fn(async (url) => { if (url.endsWith('/api/auth/session')) return { status: 200, json: async () => ({ usuario: { id: '7', rol: 'cajero' } }) }; throw new Error('timeout'); });
  const gateway = createGateway(undefined, null, null, createPedidosProxy({ cajaRf09Enabled: true, origins: ['http://localhost:3000'], fetchImpl }));
  const token = 'a'.repeat(43);
  const send = () => request(gateway).post('/api/pedidos/ventas-presenciales').set('Cookie', `sesion=ficticia; bm_csrf=${token}`).set('Origin', 'http://localhost:3000').send(body);
  await send().expect(403);
  const result = await send().set('x-csrf-token', token).expect(503); expect(result.body.incierto).toBe(true);
  const recovery = () => request(gateway).post(`/api/pedidos/operaciones/${clave}/reconciliar`).set('Cookie', `sesion=ficticia; bm_csrf=${token}`).set('Origin', 'http://localhost:3000').send({});
  await recovery().expect(403);
  expect((await recovery().set('x-csrf-token', token).expect(503)).body.incierto).toBe(true);
});
