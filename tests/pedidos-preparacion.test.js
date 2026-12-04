'use strict';

const request = require('supertest');
const { createApp } = require('../gateway/app');
const { centavos, subtotal, duracionReserva } = require('../pedidos/reglas');

test('convierte precios y calcula subtotales exactos sin coma flotante', () => {
  expect(centavos('0.1')).toBe(10n);
  expect(centavos('9999999999.99')).toBe(999999999999n);
  expect(subtotal([{ precio: '0.10', cantidad: 3 }, { precio: '0.20', cantidad: 1 }])).toBe(50n);
});

test('rechaza precios y cantidades ambiguos o inválidos', () => {
  for (const precio of [1, '-1', '01', '1.001', '1e2', '', ' 1', null]) {
    expect(() => centavos(precio)).toThrow();
  }
  for (const cantidad of [0, -1, 1.5, '1', Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => subtotal([{ precio: '1', cantidad }])).toThrow();
  }
  expect(() => subtotal([])).toThrow();
});

test('plazos iniciales autorizados y método desconocido falla cerrado', () => {
  expect(duracionReserva('tarjeta')).toBe(900);
  expect(duracionReserva('transferencia')).toBe(86400);
  expect(duracionReserva('efectivo')).toBe(1800);
  expect(() => duracionReserva('otro')).toThrow();
});

test('Gateway mantiene todas las rutas de pedidos cerradas incluso con identidad inyectada', async () => {
  const app = createApp();
  for (const [method, path] of [['get', '/api/pedidos/carrito'], ['post', '/api/pedidos'],
    ['post', '/api/pedidos/1/cancelar'], ['delete', '/api/pedidos/carrito']]) {
    const response = await request(app)[method](path).set('x-user-id', '1').set('x-user-role', 'administrador');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: 'Servicio no disponible' });
  }
});
