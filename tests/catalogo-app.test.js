'use strict';
const request = require('supertest');
const { createApp } = require('../catalogo/app');
const { createAuthorization } = require('../catalogo/authorization');
const { createApp: createGateway } = require('../gateway/app');
const { createCatalogProxy } = require('../gateway/catalogo-proxy');

const token = 'b'.repeat(43);
const cookie = `bm_access=example; bm_csrf=${token}`;
const product = { id: '1', codigo: 'P1', nombre: 'Arroz', descripcion: null, categoriaId: '1', categoria: 'Básicos',
  precio: '1.00', imagenUrl: null, activo: true, stockDisponible: 1, stockReservado: 0, stockMinimo: 1 };
const input = { codigo: 'P1', nombre: 'Arroz', descripcion: null, categoriaId: '1', precio: '1.00', imagenUrl: null, stockMinimo: 1 };
function setup(role = 'administrador') {
  const repository = {
    products: jest.fn(async () => [product]), product: jest.fn(async () => product), categories: jest.fn(async () => []),
    createProduct: jest.fn(async () => product), updateProduct: jest.fn(async () => product), deactivate: jest.fn(async () => product),
    createCategory: jest.fn(async (v) => ({ id: '1', ...v, activa: true })), updateCategory: jest.fn(async (id, v) => ({ id, ...v })),
    inventory: jest.fn(async () => [product]), movements: jest.fn(async () => []), move: jest.fn(async () => product)
  };
  const fetchImpl = jest.fn(async () => ({ status: 200, json: async () => ({ usuario: { id: '9', rol: role } }) }));
  const authorize = createAuthorization({ origins: ['http://localhost:3000'], fetchImpl });
  return { app: createApp({ repository, authorize }), repository, fetchImpl };
}
function write(app, method, path) { return request(app)[method](path).set('Cookie', cookie).set('Origin', 'http://localhost:3000').set('x-csrf-token', token); }

test('consulta pública con filtros y activa; opciones sensibles requieren sesión', async () => {
  const { app, repository } = setup();
  expect((await request(app).get('/api/catalogo/productos?q=Arroz&categoria=1')).body.items).toEqual([product]);
  expect(repository.products).toHaveBeenCalledWith({ q: 'Arroz', category: '1', low: false, inactive: false });
  expect((await request(app).get('/api/catalogo/productos?bajo=1')).status).toBe(401);
  expect((await request(app).get('/api/catalogo/productos?bajo=1').set('Cookie', cookie)).status).toBe(200);
  expect((await request(app).get('/api/catalogo/productos?categoria=no')).status).toBe(400);
  expect((await request(app).get('/api/catalogo/productos/1')).status).toBe(200);
  repository.product.mockResolvedValue({ ...product, activo: false });
  expect((await request(app).get('/api/catalogo/productos/1')).status).toBe(401);
  expect((await request(app).get('/api/catalogo/productos/1').set('Cookie', cookie)).status).toBe(200);
});
test('escrituras validan precios, URL, CSRF y roles; actor proviene de sesión', async () => {
  const { app, repository } = setup();
  expect((await write(app, 'post', '/api/catalogo/productos').send(input)).status).toBe(201);
  expect(repository.createProduct).toHaveBeenCalledWith(input, { id: '9', rol: 'administrador' });
  for (const change of [{ precio: 2 }, { precio: '-1' }, { imagenUrl: 'http://example.invalid/a' }, { extra: 1 }]) {
    expect((await write(app, 'post', '/api/catalogo/productos').send({ ...input, ...change })).status).toBe(400);
  }
  expect((await write(app, 'post', '/api/catalogo/productos').set('Origin', 'http://example.invalid').send(input)).status).toBe(403);
  expect((await write(setup('cajero').app, 'post', '/api/catalogo/productos').send(input)).status).toBe(403);
  expect((await write(app, 'post', '/api/catalogo/productos/1/desactivar').send({})).status).toBe(200);
  const { codigo, ...update } = input;
  expect((await write(app, 'put', '/api/catalogo/productos/1').send(update)).status).toBe(200);
});
test('categorías, inventario y movimientos aplican permisos y validación', async () => {
  const { app, repository } = setup();
  expect((await request(app).get('/api/catalogo/categorias')).status).toBe(200);
  expect((await write(app, 'post', '/api/catalogo/categorias').send({ nombre: 'Básicos' })).status).toBe(201);
  expect((await write(app, 'put', '/api/catalogo/categorias/1').send({ nombre: 'Básicos', activa: false })).status).toBe(200);
  expect((await request(app).get('/api/catalogo/inventario')).status).toBe(401);
  expect((await request(app).post('/api/catalogo/favoritos').send({})).status).toBe(503);
  expect((await request(setup('cajero').app).get('/api/catalogo/inventario').set('Cookie', cookie)).status).toBe(200);
  expect((await request(setup('cajero').app).get('/api/catalogo/inventario/1/movimientos').set('Cookie', cookie)).status).toBe(403);
  expect((await request(app).get('/api/catalogo/inventario/1/movimientos').set('Cookie', cookie)).status).toBe(200);
  expect((await write(app, 'post', '/api/catalogo/inventario/1/movimientos').send({ tipo: 'salida', cantidad: 1, motivo: 'Venta' })).status).toBe(201);
  expect((await write(app, 'post', '/api/catalogo/inventario/1/movimientos').send({ tipo: 'salida', cantidad: -1, motivo: 'Venta' })).status).toBe(400);
  repository.move.mockRejectedValue(Object.assign(new Error(), { code: 'STOCK' }));
  expect((await write(app, 'post', '/api/catalogo/inventario/1/movimientos').send({ tipo: 'salida', cantidad: 1, motivo: 'Venta' })).status).toBe(409);
  expect((await request(app).get('/api/catalogo/favoritos')).status).toBe(503);
});
test('Gateway reenvía sin identidad arbitraria y no modifica rutas Auth', async () => {
  const fetchImpl = jest.fn(async (url, init) => {
    if (url.includes('/api/auth/session')) return { status: 200, json: async () => ({ usuario: { id: '9', rol: 'administrador' } }) };
    expect(init.headers['x-user-id']).toBeUndefined();
    return { status: 200, text: async () => '{"items":[]}' };
  });
  const proxy = createCatalogProxy({ origins: ['http://localhost:3000'], fetchImpl });
  const app = createGateway(async () => ({ status: 401, body: { error: 'Credenciales inválidas' } }), null, proxy);
  expect((await request(app).get('/api/catalogo/inventario').set('Cookie', cookie).set('x-user-id', '99')).status).toBe(200);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect((await request(app).get('/api/catalogo/inventario')).status).toBe(401);
  expect((await request(app).get('/api/auth/session')).status).toBe(503);
});
test('errores de dependencia y duplicados no revelan detalles', async () => {
  const { app, repository } = setup();
  repository.products.mockRejectedValue(new Error('detalle privado'));
  const unavailable = await request(app).get('/api/catalogo/productos');
  expect(unavailable.status).toBe(503);
  expect(JSON.stringify(unavailable.body)).not.toContain('detalle privado');
  repository.createCategory.mockRejectedValue(Object.assign(new Error('detalle privado'), { code: 'ER_DUP_ENTRY' }));
  expect((await write(app, 'post', '/api/catalogo/categorias').send({ nombre: 'Repetida' })).status).toBe(409);
});
test('Gateway verifica rol y CSRF antes de reenviar escrituras', async () => {
  const fetchImpl = jest.fn(async (url, init) => {
    if (url.includes('/api/auth/session')) return { status: 200, json: async () => ({ usuario: { id: '9', rol: 'administrador' } }) };
    expect(init.headers.origin).toBe('http://localhost:3000');
    expect(init.headers.cookie).toBe(cookie);
    return { status: 201, text: async () => '{"item":{}}' };
  });
  const app = createGateway(undefined, null, createCatalogProxy({ origins: ['http://localhost:3000'], fetchImpl }));
  expect((await write(app, 'post', '/api/catalogo/productos').send(input)).status).toBe(201);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  expect((await write(app, 'post', '/api/catalogo/productos').set('x-csrf-token', 'bad').send(input)).status).toBe(403);
  expect(fetchImpl).toHaveBeenCalledTimes(3);
});
