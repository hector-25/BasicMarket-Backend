'use strict';

const request = require('supertest');
const { createCajaRf09 } = require('./caja-rf09');
const { createApp } = require('./app');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createApp: createGateway } = require('../gateway/app');

const id = '11111111-1111-4111-8111-111111111111';
const key = '22222222-2222-4222-8222-222222222222';
const actor = { id: '7', rol: 'cajero' };
const caja = { id, cajeroId: '7', estado: 'abierta', saldoInicialCentavos: '100', abiertaEn: '2026-12-04T00:00:00.000000Z' };

function fixture({ existing = null, replay = false, ventas = [], missing = false, commitError = false, owner = '7' } = {}) {
  let hash;
  const c = {
    beginTransaction: jest.fn(), commit: jest.fn(async () => { if (commitError) throw new Error('red'); }),
    rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql, args) => {
      if (sql.includes('information_schema.STATISTICS')) return [missing ? [] : [{ nonUnique: 0, columnName: 'cajero_abierto' }]];
      if (sql === 'SELECT nombre FROM rf09_guardia_ventas') return [[{ nombre: 'rf09_venta_bi' }, { nombre: 'rf09_venta_bu' }]];
      if (sql.includes('LIMIT 0')) return [[]];
      if (sql.startsWith('INSERT INTO rf09_operaciones')) { hash = args[3]; if (replay) { const e = new Error(); e.code = 'ER_DUP_ENTRY'; throw e; } return [{ affectedRows: 1 }]; }
      if (sql.startsWith('SELECT CAST(actor_id')) return [[existing || { actorId: '7', tipo: args && args[0] === key ? fixture.tipo : 'apertura', hash, estado: replay ? 'completado' : 'pendiente', resultado: replay ? JSON.stringify({ caja }) : null }]];
      if (sql.startsWith('INSERT INTO rf09_cajas')) return [{ affectedRows: 1 }];
      if (sql.includes('SELECT DATE_FORMAT(cerrada_en')) return [[{ cerradaEn: '2026-12-04T00:00:00.000000Z' }]];
      if (sql.includes('FROM rf09_cajas WHERE id=? FOR UPDATE')) return [[{ ...caja, cajeroId: owner }]];
      if (sql.includes('FROM rf09_cajas WHERE id=?')) return [[caja]];
      if (sql.startsWith('SELECT estado,CAST(total_centavos')) return [ventas];
      if (sql.startsWith('UPDATE rf09_cajas')) return [{ affectedRows: 1 }];
      if (sql.startsWith('INSERT INTO rf09_auditoria') || sql.startsWith('UPDATE rf09_operaciones')) return [{ affectedRows: 1 }];
      throw new Error(`Consulta inesperada: ${sql}`);
    })
  };
  return { c, service: createCajaRf09({ pool: { getConnection: async () => c }, uuid: () => id }) };
}

describe('caja RF-09: transacciones candidatas', () => {
  beforeEach(() => { fixture.tipo = 'apertura'; });
  test('apertura persiste auditoría y operación antes del commit', async () => {
    const { c, service } = fixture();
    expect(await service.abrir(actor, { clave: key, saldoInicialCentavos: '100' })).toEqual({ caja });
    expect(c.commit).toHaveBeenCalledTimes(1);
    expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO rf09_auditoria'))).toBe(true);
    expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('UPDATE rf09_operaciones'))).toBe(true);
  });
  test('rechaza datos y roles antes de acceder a base', async () => {
    const { c, service } = fixture();
    await expect(service.abrir(actor, { clave: key, saldoInicialCentavos: 100 })).rejects.toMatchObject({ code: 'INVALIDO' });
    await expect(service.abrir({ ...actor, rol: 'cliente' }, { clave: key, saldoInicialCentavos: '100' })).rejects.toMatchObject({ code: 'DENEGADO' });
    expect(c.beginTransaction).not.toHaveBeenCalled();
  });
  test('migración incompleta falla cerrada', async () => {
    const { c, service } = fixture({ missing: true });
    await expect(service.actual(actor)).rejects.toMatchObject({ code: 'INVARIANTE' });
    expect(c.rollback).toHaveBeenCalled();
  });
  test('commit incierto destruye conexión y no comunica éxito', async () => {
    const { c, service } = fixture({ commitError: true });
    await expect(service.abrir(actor, { clave: key, saldoInicialCentavos: '100' })).rejects.toMatchObject({ code: 'INCIERTO' });
    expect(c.destroy).toHaveBeenCalled(); expect(c.release).not.toHaveBeenCalled();
  });
  test('clave usada por otro actor rechaza sin escribir caja', async () => {
    const { c, service } = fixture({ existing: { actorId: '8', tipo: 'apertura', hash: Buffer.alloc(32), estado: 'completado', resultado: '{}' } });
    await expect(service.abrir(actor, { clave: key, saldoInicialCentavos: '100' })).rejects.toMatchObject({ code: 'CONFLICTO' });
    expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO rf09_cajas'))).toBe(false);
  });
  test('reintento con misma clave y carga devuelve resultado sin segunda apertura', async () => {
    const { c, service } = fixture({ replay: true });
    expect(await service.abrir(actor, { clave: key, saldoInicialCentavos: '100' })).toEqual({ caja });
    expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO rf09_cajas'))).toBe(false);
    expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO rf09_auditoria'))).toBe(false);
  });
  test('impide cierre con venta pendiente', async () => {
    fixture.tipo = 'cierre'; const { c, service } = fixture({ ventas: [{ estado: 'incierto', total: '300' }] });
    await expect(service.cerrar(actor, id, { clave: key, efectivoContadoCentavos: '100' })).rejects.toMatchObject({ code: 'CONFLICTO' });
    expect(c.rollback).toHaveBeenCalled();
    expect(c.execute.mock.calls.some(([sql]) => sql.startsWith('UPDATE rf09_cajas'))).toBe(false);
  });
  test('impide operar caja ajena', async () => {
    fixture.tipo = 'cierre'; const { service } = fixture({ owner: '8' });
    await expect(service.cerrar(actor, id, { clave: key, efectivoContadoCentavos: '100' })).rejects.toMatchObject({ code: 'DENEGADO' });
  });
  test('cierre calcula diferencia exacta y audita', async () => {
    fixture.tipo = 'cierre'; const { service } = fixture({ ventas: [{ estado: 'completada', total: '250' }] });
    const result = await service.cerrar(actor, id, { clave: key, efectivoContadoCentavos: '300' });
    expect(result.caja).toMatchObject({ ingresosCentavos: '250', efectivoEsperadoCentavos: '350', diferenciaCentavos: '-50' });
  });
});

describe('fronteras de caja', () => {
  const authorize = (role) => (roles) => (req, res, next) => { if (!roles.includes(role)) return res.sendStatus(403); req.catalogoActor = { id: '7', rol: role }; return next(); };
  test('flag apagado devuelve 503', async () => {
    const gateway = createGateway(undefined, null, null, createPedidosProxy());
    expect((await request(gateway).get('/api/pedidos/cajas/actual')).status).toBe(503);
  });
  test('el servicio vuelve a validar rol y consulta del cajero', async () => {
    const cajaRf09 = { actual: jest.fn(async () => ({ caja: null })) };
    expect((await request(createApp({ cajaRf09, authorize: authorize('cliente') })).get('/api/pedidos/cajas/actual')).status).toBe(403);
    expect((await request(createApp({ cajaRf09, authorize: authorize('cajero') })).get('/api/pedidos/cajas/actual')).body).toEqual({ caja: null });
    expect(cajaRf09.actual).toHaveBeenCalledTimes(1);
  });
});
