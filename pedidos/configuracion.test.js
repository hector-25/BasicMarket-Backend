'use strict';

const request = require('supertest');
const { createApp } = require('./app');
const { createOrderCore } = require('./nucleo');
const { createAuthorization } = require('../catalogo/authorization');

const admin = { id: '7', rol: 'administrador' };
const datos = { nombreComercial: 'Tienda', direccion: 'Calle 1', telefono: '123', horarios: 'Lunes', tarifaCentavos: '250', motivo: 'Actualización' };
const anterior = { nombreComercial: null, direccion: null, telefono: null, horarios: null, tarifaCentavos: '150' };

function fixture() {
  const conn = {
    execute: jest.fn(async (sql) => {
      if (sql.startsWith('SELECT nombre_comercial')) return [[anterior]];
      return [{ affectedRows: 1 }];
    }),
    beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn()
  };
  const pool = { getConnection: jest.fn(async () => conn) };
  return { conn, pool, core: createOrderCore({ pool, catalog: async () => null }) };
}

describe('Configuración general de tienda', () => {
  test('escritura serializada y auditorías en la misma transacción', async () => {
    const { core, conn } = fixture();
    const result = await core.guardarConfiguracion(admin, datos);
    expect(result).toEqual(expect.objectContaining({ tarifaCentavos: '250' }));
    expect(result).not.toHaveProperty('motivo');
    const calls = conn.execute.mock.calls;
    expect(calls.find(([sql]) => sql.includes('FOR UPDATE'))).toBeDefined();
    expect(calls.find(([sql]) => sql.startsWith('INSERT INTO auditoria_configuracion_pedidos'))[1]).toEqual(['7', '150', '250', datos.motivo]);
    const audit = calls.find(([sql]) => sql.startsWith('INSERT INTO auditoria_configuracion_tienda'))[1];
    expect(JSON.parse(audit[1])).toEqual(anterior);
    expect(JSON.parse(audit[2])).toEqual(result);
    expect(conn.commit).toHaveBeenCalledTimes(1);
  });

  test.each([{ tarifaCentavos: 1 }, { tarifaCentavos: '01' }, { tarifaCentavos: '18446744073709551616' }, { motivo: ' ' }, { horarios: '' }, { adicional: true }])('rechaza datos inválidos %j antes de abrir transacción', async (bad) => {
    const { core, pool } = fixture();
    await expect(core.guardarConfiguracion(admin, { ...datos, ...bad })).rejects.toMatchObject({ code: 'INVALIDO' });
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  test('rechaza actor no administrador y devuelve lectura inicial pendiente', async () => {
    const { core } = fixture();
    await expect(core.guardarConfiguracion({ id: '2', rol: 'cajero' }, datos)).rejects.toMatchObject({ code: 'DENEGADO' });
    await expect(core.obtenerConfiguracion(admin)).resolves.toEqual(anterior);
  });

  test('lectura devuelve tarifa persistida como cadena', async () => {
    const { core, conn } = fixture();
    const completa = { ...anterior, nombreComercial: 'Tienda', direccion: 'Calle', telefono: '123', horarios: 'Lunes' };
    conn.execute.mockImplementation(async (sql) => sql.startsWith('SELECT nombre_comercial') ? [[completa]] : [{ affectedRows: 1 }]);
    await expect(core.obtenerConfiguracion(admin)).resolves.toEqual(completa);
  });

  test('primera configuración conserva tarifa real y queda visible tras PUT', async () => {
    const { core, conn } = fixture();
    let row = { ...anterior };
    conn.execute.mockImplementation(async (sql, args) => {
      if (sql.startsWith('SELECT nombre_comercial')) return [[row]];
      if (sql.startsWith('UPDATE configuracion_pedidos')) {
        row = { nombreComercial: args[0], direccion: args[1], telefono: args[2], horarios: args[3], tarifaCentavos: args[4] };
      }
      return [{ affectedRows: 1 }];
    });
    const authorize = () => (req, res, next) => { req.catalogoActor = admin; next(); };
    const app = createApp({ configuracion: core, authorize });
    expect((await request(app).get('/api/pedidos/configuracion')).body).toEqual({ configuracion: null, tarifaCentavos: '150' });
    const put = await request(app).put('/api/pedidos/configuracion').send(datos);
    expect(put.status).toBe(200);
    const get = await request(app).get('/api/pedidos/configuracion');
    expect(get.body.configuracion).toEqual({ nombreComercial: datos.nombreComercial, direccion: datos.direccion, telefono: datos.telefono, horarios: datos.horarios, tarifaCentavos: '250' });
    expect(conn.execute.mock.calls.some(([sql]) => sql.startsWith('INSERT INTO auditoria_configuracion_tienda'))).toBe(true);
  });

  test.each([{ rows: [{ ...anterior, nombreComercial: 'Existente' }] }, { rows: [] }, { rows: [{ ...anterior, tarifaCentavos: 'incorrecta' }] }])('fila parcial, ausente o tarifa inválida responde 503', async ({ rows }) => {
    const { core, conn } = fixture();
    conn.execute.mockImplementation(async (sql) => sql.startsWith('SELECT nombre_comercial') ? [rows] : [{ affectedRows: 1 }]);
    const authorize = () => (req, res, next) => { req.catalogoActor = admin; next(); };
    const response = await request(createApp({ configuracion: core, authorize })).get('/api/pedidos/configuracion');
    expect(response.status).toBe(503);
    expect(response.body).not.toHaveProperty('tarifaCentavos');
  });

  test('fallo de auditoría revierte el cambio de tarifa y configuración', async () => {
    const { core, conn } = fixture();
    const original = conn.execute.getMockImplementation();
    conn.execute.mockImplementation(async (sql, args) => {
      if (sql.startsWith('INSERT INTO auditoria_configuracion_tienda')) throw new Error('dependencia');
      return original(sql, args);
    });
    await expect(core.guardarConfiguracion(admin, datos)).rejects.toThrow();
    expect(conn.rollback).toHaveBeenCalledTimes(1);
    expect(conn.commit).not.toHaveBeenCalled();
  });

  test('GET y PUT devuelven contrato y errores sin caché', async () => {
    const configuracion = { obtenerConfiguracion: jest.fn(async () => anterior), guardarConfiguracion: jest.fn(async (_, body) => body) };
    const authorize = () => (req, res, next) => { req.catalogoActor = admin; next(); };
    const app = createApp({ configuracion, authorize });
    const get = await request(app).get('/api/pedidos/configuracion');
    expect(get.status).toBe(200); expect(get.headers['cache-control']).toBe('no-store');
    expect(get.body).toEqual({ configuracion: null, tarifaCentavos: '150' });
    expect((await request(app).put('/api/pedidos/configuracion').send(datos)).status).toBe(200);
    configuracion.obtenerConfiguracion.mockRejectedValueOnce(new Error('dependencia'));
    expect((await request(app).get('/api/pedidos/configuracion')).status).toBe(503);
    configuracion.guardarConfiguracion.mockRejectedValueOnce(Object.assign(new Error(), { code: 'INVALIDO' }));
    expect((await request(app).put('/api/pedidos/configuracion').send({})).status).toBe(400);
  });

  test('autorización real rechaza roles y escrituras sin CSRF', async () => {
    const makeApp = (rol) => createApp({ configuracion: {}, authorize: createAuthorization({ origins: ['https://example.test'], fetchImpl: async () => ({ status: 200, json: async () => ({ usuario: { id: '7', rol } }) }) }) });
    const denied = await request(makeApp('cajero')).get('/api/pedidos/configuracion').set('Cookie', 'sesion=ficticia');
    expect(denied.status).toBe(403); expect(denied.headers['cache-control']).toBe('no-store');
    const csrf = await request(makeApp('administrador')).put('/api/pedidos/configuracion').set('Cookie', 'sesion=ficticia').send(datos);
    expect(csrf.status).toBe(403);
    expect((await request(makeApp('administrador')).get('/api/pedidos/configuracion')).status).toBe(401);
  });
});
