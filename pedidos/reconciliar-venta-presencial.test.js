'use strict';
const request = require('supertest');
const { createApp } = require('./app');
const { createReconciliarVentaPresencial } = require('./reconciliar-venta-presencial');
const clave = '22222222-2222-4222-8222-222222222222';
const cajaId = '11111111-1111-4111-8111-111111111111';
const solicitud = { cajaId, items: [{ productoId: '1', cantidad: 1 }], totalEsperadoCentavos: '230', efectivoRecibidoCentavos: '300' };
const auth = (rol) => () => (req, res, next) => { req.catalogoActor = { id: '7', rol }; return rol === 'cajero' ? next() : res.sendStatus(403); };
test('reconstruye exclusivamente el snapshot durable y reintenta idéntica clave tras timeout', async () => {
  const fases = { obtener: jest.fn(async () => ({ solicitud })) };
  const orquestador = { avanzar: jest.fn().mockRejectedValueOnce(Object.assign(new Error(), { code: 'INCIERTO' })).mockResolvedValue({ venta: { estado: 'completada' } }) };
  const reconciliar = createReconciliarVentaPresencial({ fases, orquestador, preflight: async () => true });
  const app = createApp({ authorize: auth('cajero'), ventaPresencial: { reconciliar } });
  await request(app).post(`/api/pedidos/operaciones/${clave}/reconciliar`).send({}).expect(503);
  const result = await request(app).post(`/api/pedidos/operaciones/${clave}/reconciliar`).send({}).expect(200);
  expect(result.body.operacion).toMatchObject({ clave, tipo: 'venta', estado: 'completado' });
  expect(orquestador.avanzar).toHaveBeenCalledTimes(2);
  expect(orquestador.avanzar.mock.calls[0][1]).toEqual({ ...solicitud, clave });
  expect(orquestador.avanzar.mock.calls[1][1]).toEqual({ ...solicitud, clave });
});
test('prohíbe otros roles y cuerpos que intentan reemplazar el snapshot', async () => {
  const reconciliar = jest.fn();
  await request(createApp({ authorize: auth('cliente'), ventaPresencial: { reconciliar } })).post(`/api/pedidos/operaciones/${clave}/reconciliar`).send({}).expect(403);
  await request(createApp({ authorize: auth('cajero'), ventaPresencial: { reconciliar } })).post(`/api/pedidos/operaciones/${clave}/reconciliar`).send({ solicitud }).expect(400);
  expect(reconciliar).not.toHaveBeenCalled();
});
test('no reanuda sin guardias ni acepta snapshot con clave inyectada', async () => {
  const fases = { obtener: jest.fn(async () => ({ solicitud: { ...solicitud, clave } })) }; const orquestador = { avanzar: jest.fn() };
  const closed = createReconciliarVentaPresencial({ fases, orquestador, preflight: async () => false });
  await expect(closed({ id: '7', rol: 'cajero' }, clave)).rejects.toMatchObject({ code: 'INCIERTO' }); expect(fases.obtener).not.toHaveBeenCalled();
  const open = createReconciliarVentaPresencial({ fases, orquestador, preflight: async () => true });
  await expect(open({ id: '7', rol: 'cajero' }, clave)).rejects.toMatchObject({ code: 'INCIERTO' }); expect(orquestador.avanzar).not.toHaveBeenCalled();
});
