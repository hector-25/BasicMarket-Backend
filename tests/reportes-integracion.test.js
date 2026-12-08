'use strict';
const request = require('supertest');
const express = require('express');
const { createServiceAuth } = require('../interno/servicio');
const { createReporteInterno } = require('../pedidos/reporte-interno');
const { createAgregador } = require('../reportes/agregador');
const { createFuentes } = require('../reportes/fuentes');
const { createApp } = require('../reportes/app');
const { periodo } = require('../reportes/periodo');
const id = 'f93e92d7-0aa9-44cb-a34a-a9cacd4e8bd1';
const pagoId = '5c42db7f-4dfb-4c60-bc4e-21162ca82a00';
const filtro = { desde: '2026-01-01', hasta: '2026-01-31' };
function fuente(estado = 'confirmado') {
  return { inventario: async () => ({ items: [] }), pedidos: async () => ({ pedidos: [], ventas: [], cajas: [] }), pagos: async () => ({ items: [{ id: pagoId, pedidoId: id, ventaId: null, importeCentavos: '680', metodo: 'efectivo', estado: 'pagado', confirmadoEn: '2026-01-01T06:00:00Z' }] }), lookup: jest.fn(async () => ({ pedidos: [{ id, estado, totalCentavos: '680' }], ventas: [] })) };
}
test('concilia cobro de pedido creado fuera del rango sin sumar ventas', async () => {
  const fuentes = fuente(); const data = await createAgregador({ fuentes }).consultar(filtro);
  expect(fuentes.lookup).toHaveBeenCalledWith([id]); expect(data.resumen.ingresosConfirmadosCentavos).toBe('680');
  expect(data.pagos.items[0].conciliacion).toBe('conciliado'); expect(data.resumen.reembolsosCentavos).toBeNull();
});
test('excluye cancelados y falla cerrado al faltar origen o si falla fuente', async () => {
  const cancelado = await createAgregador({ fuentes: fuente('cancelado') }).consultar(filtro);
  expect(cancelado.resumen.ingresosConfirmadosCentavos).toBe('0'); expect(cancelado.resumen.conciliacion).toBe('pendiente');
  const f = fuente(); f.lookup = async () => ({ pedidos: [], ventas: [] });
  await expect(createAgregador({ fuentes: f }).consultar(filtro)).rejects.toThrow();
  f.lookup = async () => { throw Error('caída'); };
  await expect(createAgregador({ fuentes: f }).consultar(filtro)).rejects.toThrow();
});
test('lookup interno exige HMAC, limita y no filtra por fecha', async () => {
  const auth = createServiceAuth({ key: 'k'.repeat(40), service: 'reportes' });
  const execute = jest.fn().mockResolvedValueOnce([[{ id, estado: 'confirmado', totalCentavos: '680' }]]).mockResolvedValueOnce([[]]);
  const pool = { getConnection: async () => ({ execute, query: async () => {}, commit: async () => {}, release: () => {}, destroy: () => {} }) };
  const app = express().use(createReporteInterno({ pool, serviceAuth: auth }));
  await request(app).get(`/api/interno/pedidos/reporte-lookup?ids=${id}`).expect(401);
  await request(app).get('/api/interno/pedidos/reporte-lookup?ids=no').set('x-service-token', auth.token()).expect(400);
  const r = await request(app).get(`/api/interno/pedidos/reporte-lookup?ids=${id}`).set('x-service-token', auth.token()).expect(200);
  expect(r.body.pedidos[0].id).toBe(id); expect(execute.mock.calls[0][0]).not.toContain('creado_en');
});
test('cliente usa puerta Gateway y token nuevo', async () => {
  const auth = createServiceAuth({ key: 'k'.repeat(40), service: 'reportes' });
  const fetchImpl = jest.fn(async () => ({ status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ items: [] }) }));
  const client = createFuentes({ serviceAuth: auth, fetchImpl }); await client.pagos(filtro); await client.inventario();
  expect(fetchImpl.mock.calls[0][0]).toContain('/api/interno/reportes/pagos?desde=2026-01-01&hasta=2026-01-31');
  expect(fetchImpl.mock.calls[0][1].headers['x-service-token']).not.toBe(fetchImpl.mock.calls[1][1].headers['x-service-token']);
});
test('reporte HTTP devuelve datos conciliados y audita; no entrega datos si falla auditoría', async () => {
  const authorize = () => (req, res, next) => { if (req.get('x-role') !== 'administrador') return res.sendStatus(403); req.catalogoActor = { id: '3' }; next(); };
  const registrar = jest.fn(async () => {}); const reportes = createAgregador({ fuentes: fuente() });
  const app = createApp({ authorize, reportes, auditoria: { registrar } });
  const url = '/api/reportes?desde=2026-01-01&hasta=2026-01-31';
  await request(app).get(url).set('x-role', 'cajero').expect(403);
  const result = await request(app).get(url).set('x-role', 'administrador').expect(200);
  expect(result.body.resumen.ingresosConfirmadosCentavos).toBe('680'); expect(registrar).toHaveBeenCalledTimes(1);
  registrar.mockRejectedValueOnce(Error('caída'));
  await request(app).get(url).set('x-role', 'administrador').expect(503);
});
test('fecha histórica utiliza zona real de Guayaquil y rechaza fechas fuera de MySQL', () => {
  expect(periodo({ desde: '1993-01-15', hasta: '1993-01-15' }).inicioUtc).toBe('1993-01-15T04:00:00.000Z');
  expect(periodo({ desde: '0999-01-01', hasta: '0999-01-01' })).toBeNull();
});
test('lectura periódica de Pedidos usa instantánea y falla cerrada ante error SQL', async () => {
  const auth = createServiceAuth({ key: 'k'.repeat(40), service: 'reportes' });
  const execute = jest.fn().mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);
  const pool = { getConnection: async () => ({ execute, query: async () => {}, commit: async () => {}, release: () => {}, destroy: () => {} }) };
  const app = express().use(createReporteInterno({ pool, serviceAuth: auth }));
  const path = '/api/interno/pedidos/reporte?desde=2026-01-01&hasta=2026-01-31';
  await request(app).get(path).set('x-service-token', auth.token()).expect(200);
  expect(execute.mock.calls[0][1]).toEqual(['2026-01-01 05:00:00', '2026-02-01 05:00:00']);
  expect(execute.mock.calls[2][0]).toContain('c.cerrada_en>=?');
  expect(execute.mock.calls[2][1]).toEqual(['2026-01-01 05:00:00', '2026-02-01 05:00:00', '2026-01-01 05:00:00', '2026-02-01 05:00:00']);
  execute.mockRejectedValueOnce(Error('permiso'));
  await request(app).get(path).set('x-service-token', auth.token()).expect(503);
});
test('fuente devuelve modalidad y montos de cierre real, y nulos si no existen', async () => {
  const auth = createServiceAuth({ key: 'k'.repeat(40), service: 'reportes' });
  const cajaId = '905e92d7-0aa9-44cb-a34a-a9cacd4e8bd1';
  const pedido = { id, estado: 'confirmado', modalidad: 'domicilio', metodoPago: 'efectivo', totalCentavos: '680', creadoEn: '2026-01-01T06:00:00Z' };
  const caja = { id: cajaId, estado: 'cerrada', saldoInicialCentavos: '0', abiertaEn: '2025-12-31T05:00:00Z', cerradaEn: '2026-01-01T06:00:00Z', cierre: JSON.stringify({ caja: { id: cajaId, estado: 'cerrada', ingresosCentavos: '680', efectivoEsperadoCentavos: '680', efectivoContadoCentavos: '670', diferenciaCentavos: '-10' } }) };
  const execute = jest.fn().mockResolvedValueOnce([[pedido]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[caja]]);
  const pool = { getConnection: async () => ({ execute, query: async () => {}, commit: async () => {}, release: () => {}, destroy: () => {} }) };
  const app = express().use(createReporteInterno({ pool, serviceAuth: auth }));
  const path = '/api/interno/pedidos/reporte?desde=2026-01-01&hasta=2026-01-31';
  const res = await request(app).get(path).set('x-service-token', auth.token()).expect(200);
  expect(res.body.pedidos[0]).toMatchObject({ modalidad: 'domicilio', metodoPago: 'efectivo' });
  expect(res.body.cajas[0]).toMatchObject({ ingresosCentavos: '680', efectivoEsperadoCentavos: '680', efectivoContadoCentavos: '670', diferenciaCentavos: '-10' });
  const f = fuente(); f.pedidos = async () => res.body;
  expect((await createAgregador({ fuentes: f }).consultar(filtro)).pedidos.porModalidad).toEqual({ retiro: 0, domicilio: 1 });
  execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ ...caja, cierre: null }]]);
  const sinCierre = await request(app).get(path).set('x-service-token', auth.token()).expect(200);
  expect(sinCierre.body.cajas[0]).toMatchObject({ ingresosCentavos: null, efectivoEsperadoCentavos: null, efectivoContadoCentavos: null, diferenciaCentavos: null });
  execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ ...caja, cierre: JSON.stringify({ caja: { id: cajaId, estado: 'cerrada', ingresosCentavos: '680' } }) }]]);
  const parcial = await request(app).get(path).set('x-service-token', auth.token()).expect(200);
  expect(parcial.body.cajas[0]).toMatchObject({ ingresosCentavos: '680', efectivoEsperadoCentavos: null, efectivoContadoCentavos: null, diferenciaCentavos: null });
  execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ ...caja, cierre: JSON.stringify({ caja: { id: cajaId, estado: 'cerrada', ingresosCentavos: -1 } }) }]]);
  await request(app).get(path).set('x-service-token', auth.token()).expect(503);
});
test('modalidad y estado de pago no válidos fallan cerrados', async () => {
  const f = fuente(); f.pedidos = async () => ({ pedidos: [{ id, estado: 'confirmado', modalidad: 'otra', metodoPago: 'efectivo', totalCentavos: '680' }], ventas: [], cajas: [] });
  await expect(createAgregador({ fuentes: f }).consultar(filtro)).rejects.toThrow();
  const g = fuente(); g.pagos = async () => ({ items: [{ id: pagoId, pedidoId: id, ventaId: null, importeCentavos: '680', metodo: 'efectivo', estado: 'pendiente', confirmadoEn: '2026-01-01T06:00:00Z' }] });
  await expect(createAgregador({ fuentes: g }).consultar(filtro)).rejects.toThrow();
});
