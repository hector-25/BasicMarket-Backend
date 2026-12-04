'use strict';

const request = require('supertest');
const { createApp: gatewayApp } = require('../gateway/app');
const { createApp: pedidosApp } = require('../pedidos/app');
const { createApp: pagosApp } = require('../pagos/app');
const { createApp: authApp } = require('../autenticacion/app');
const { createPedidosProxy } = require('../gateway/pedidos-proxy');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createAdminProxy } = require('../gateway/admin-proxy');
const { createDashboard } = require('../gateway/dashboard');
const { createAuthorization } = require('../catalogo/authorization');
const { createCsrf } = require('../autenticacion/http/csrf');

const origin = 'https://ejemplo.invalid';
const datos = { nombreComercial: 'Tienda', direccion: 'Calle 1', telefono: '123', horarios: 'Lunes', tarifaCentavos: '250', motivo: 'Actualización' };

function fixture() {
  let rol = 'administrador';
  let fila = { nombreComercial: null, direccion: null, telefono: null, horarios: null, tarifaCentavos: '150' };
  const configuracion = {
    obtenerConfiguracion: jest.fn(async () => fila),
    guardarConfiguracion: jest.fn(async (actor, body) => {
      if (!body.motivo) throw Object.assign(new Error(), { code: 'INVALIDO' });
      const { motivo, ...resto } = body;
      fila = resto;
      return fila;
    })
  };
  const repository = { contarPedidos: jest.fn(async () => 57) };
  const resumen = { contarConfirmados: jest.fn(async () => 3) };
  const usuariosAdmin = { resumen: jest.fn(async () => ({ status: 200, body: { total: 4 } })), obtener: jest.fn() };
  const envios = [];
  let gateway;
  const transporte = async (url, init = {}) => {
    const destino = new URL(url);
    envios.push({ puerto: destino.port, path: destino.pathname + destino.search, init });
    const app = { '4000': gateway, '4001': auth, '4003': pedidos, '4004': pagos }[destino.port];
    if (!app) throw new Error('Destino no disponible');
    let llamada = request(app)[(init.method || 'GET').toLowerCase()](destino.pathname + destino.search);
    for (const [nombre, valor] of Object.entries(init.headers || {})) llamada = llamada.set(nombre, valor);
    if (init.body !== undefined) llamada = llamada.send(init.body);
    const response = await llamada;
    return { status: response.status, text: async () => response.text, json: async () => response.body };
  };
  const authorize = createAuthorization({ fetchImpl: transporte, origins: [origin] });
  const pedidos = pedidosApp({ repository, configuracion, authorize, orders: { listar: jest.fn() } });
  const pagos = pagosApp({ resumen, authorize });
  const auth = authApp(undefined, { usuariosAdmin }, undefined, authorize);
  const session = { session: (req, res) => res.json({ usuario: { id: '7', rol } }) };
  const catalogo = (req, res) => res.json({ items: req.query.bajo ? [{ id: 'bajo' }] : [{ id: '1' }, { id: '2' }] });
  const dashboard = createDashboard({ fetchImpl: transporte });
  const adminOnly = authorize(['administrador']);
  gateway = gatewayApp(undefined, session, catalogo,
    createPedidosProxy({ fetchImpl: transporte, origins: [origin] }), null,
    createPagosProxy({ fetchImpl: transporte, resumenEnabled: true, efectivoEnabled: false }), null,
    createAdminProxy({ fetchImpl: transporte }),
    (req, res, next) => adminOnly(req, res, () => dashboard(req, res, next)));
  const token = createCsrf().generate();
  return { gateway, configuracion, repository, resumen, usuariosAdmin, envios, token,
    cookie: `sesion=ficticia; bm_csrf=${token}`, setRol: (value) => { rol = value; } };
}

test('GET y PUT configuración atraviesan Gateway y servicio con identidad y CSRF', async () => {
  const f = fixture();
  const inicial = await request(f.gateway).get('/api/pedidos/configuracion').set('Cookie', f.cookie);
  expect(inicial.status).toBe(200);
  expect(inicial.body).toEqual({ configuracion: null, tarifaCentavos: '150' });
  const actualizado = await request(f.gateway).put('/api/pedidos/configuracion').set('Cookie', f.cookie)
    .set('Origin', origin).set('X-CSRF-Token', f.token).send(datos);
  expect(actualizado.status).toBe(200);
  expect(f.configuracion.guardarConfiguracion).toHaveBeenCalledWith({ id: '7', rol: 'administrador' }, datos);
  const envio = f.envios.find((x) => x.puerto === '4003' && x.init.method === 'PUT');
  expect(envio.init.headers).toMatchObject({ cookie: f.cookie, origin, 'x-csrf-token': f.token });
  expect(JSON.parse(envio.init.body)).toEqual(datos);
  expect((await request(f.gateway).get('/api/pedidos/configuracion').set('Cookie', f.cookie)).body.configuracion).toEqual(actualizado.body.configuracion);
  expect(actualizado.headers['cache-control']).toBe('no-store');
});

test('PUT inválido y solicitudes sin CSRF u origen confiable no modifican configuración', async () => {
  const f = fixture();
  expect((await request(f.gateway).put('/api/pedidos/configuracion').set('Cookie', f.cookie).send(datos)).status).toBe(403);
  expect((await request(f.gateway).put('/api/pedidos/configuracion').set('Cookie', f.cookie).set('Origin', 'https://ajeno.invalid').set('X-CSRF-Token', f.token).send(datos)).status).toBe(403);
  expect(f.configuracion.guardarConfiguracion).not.toHaveBeenCalled();
  const invalid = await request(f.gateway).put('/api/pedidos/configuracion').set('Cookie', f.cookie).set('Origin', origin).set('X-CSRF-Token', f.token).send({});
  expect(invalid.status).toBe(400);
});

test('resúmenes alcanzan las rutas específicas antes de las rutas por id', async () => {
  const f = fixture();
  const pedidos = await request(f.gateway).get('/api/pedidos/resumen').set('Cookie', f.cookie);
  const pagos = await request(f.gateway).get('/api/pagos/resumen').set('Cookie', f.cookie);
  const usuarios = await request(f.gateway).get('/api/admin/usuarios/resumen').set('Cookie', f.cookie);
  expect(pedidos.body).toEqual({ totalPedidos: 57 });
  expect(pagos.body).toEqual({ pagosConfirmados: 3 });
  expect(usuarios.body).toEqual({ total: 4 });
  expect([pedidos.status, pagos.status, usuarios.status]).toEqual([200, 200, 200]);
  expect(f.usuariosAdmin.obtener).not.toHaveBeenCalled();
});

test.each(['cliente', 'cajero', 'repartidor'])('rol %s no accede a funciones administrativas', async (rol) => {
  const f = fixture(); f.setRol(rol);
  for (const path of ['/api/pedidos/configuracion', '/api/pedidos/resumen', '/api/pagos/resumen', '/api/admin/dashboard']) {
    expect((await request(f.gateway).get(path).set('Cookie', f.cookie)).status).toBe(403);
  }
  expect((await request(f.gateway).put('/api/pedidos/configuracion').set('Cookie', f.cookie).set('Origin', origin).set('X-CSRF-Token', f.token).send(datos)).status).toBe(403);
  expect(f.configuracion.guardarConfiguracion).not.toHaveBeenCalled();
});

test('sin sesión se rechazan lecturas y dashboard', async () => {
  const f = fixture();
  for (const path of ['/api/pedidos/configuracion', '/api/pedidos/resumen', '/api/pagos/resumen', '/api/admin/dashboard']) {
    expect((await request(f.gateway).get(path)).status).toBe(401);
  }
});

test('dashboard combina respuestas reales de las rutas y no sustituye fallos por ceros', async () => {
  const f = fixture();
  const ok = await request(f.gateway).get('/api/admin/dashboard').set('Cookie', f.cookie);
  expect(ok.status).toBe(200);
  expect(ok.body).toMatchObject({ productos: 2, usuarios: 4, pedidos: 57, pagosConfirmados: 3, stockBajo: [{ id: 'bajo' }] });
  expect(ok.body.pedidosRecientes).toBeNull();
  expect(f.usuariosAdmin.obtener).not.toHaveBeenCalled();
  f.repository.contarPedidos.mockRejectedValueOnce(new Error('dependencia'));
  f.resumen.contarConfirmados.mockRejectedValueOnce(new Error('dependencia'));
  const parcial = await request(f.gateway).get('/api/admin/dashboard').set('Cookie', f.cookie);
  expect(parcial.status).toBe(200);
  expect(parcial.body).toMatchObject({ productos: 2, usuarios: 4, pedidos: null, pagosConfirmados: null });
  expect(parcial.headers['cache-control']).toBe('no-store');
});

test('dashboard conserva ceros cuando provienen de los servicios', async () => {
  const f = fixture();
  f.repository.contarPedidos.mockResolvedValue(0);
  f.resumen.contarConfirmados.mockResolvedValue(0);
  f.usuariosAdmin.resumen.mockResolvedValue({ status: 200, body: { total: 0 } });
  const response = await request(f.gateway).get('/api/admin/dashboard').set('Cookie', f.cookie);
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ usuarios: 0, pedidos: 0, pagosConfirmados: 0 });
});
