'use strict';

const { iniciar, revisar, transicion } = require('../pagos/transferencia-reglas');
const request = require('supertest');
const { createApp } = require('../pagos/app');
const cliente = { id: '1', rol: 'cliente' };
const admin = { id: '2', rol: 'administrador' };
const pedidoId = '11111111-1111-4111-8111-111111111111';
const clave = '22222222-2222-4222-8222-222222222222';

test('valida el intento sin admitir importe ni campos adicionales', () => {
  expect(iniciar(cliente, { pedidoId, clave })).toEqual({ pedidoId, clave, actorId: '1' });
  expect(() => iniciar(cliente, { pedidoId, clave, importeCentavos: 1 })).toThrow(expect.objectContaining({ code: 'INVALIDO' }));
  expect(() => iniciar(cliente, { pedidoId, clave: 'invalida' })).toThrow(expect.objectContaining({ code: 'INVALIDO' }));
  expect(() => iniciar(admin, { pedidoId, clave })).toThrow(expect.objectContaining({ code: 'DENEGADO' }));
});

test('solo administrador revisa con decisión y motivo válidos', () => {
  expect(revisar(admin, pedidoId, { decision: 'rechazar', motivo: ' ilegible ' })).toEqual({ pagoId: pedidoId, actorId: '2', decision: 'rechazar', motivo: 'ilegible' });
  expect(() => revisar(cliente, pedidoId, { decision: 'aprobar', motivo: 'revision' })).toThrow(expect.objectContaining({ code: 'DENEGADO' }));
  for (const body of [{ decision: 'aprobar', motivo: '' }, { decision: 'otra', motivo: 'x' }, { decision: 'aprobar', motivo: 'x\ny' }]) {
    expect(() => revisar(admin, pedidoId, body)).toThrow(expect.objectContaining({ code: 'INVALIDO' }));
  }
});

test('solo describe transiciones, nunca acredita aprobación o vigencia', () => {
  expect(transicion('pendiente_comprobante', 'adjuntar')).toBe('pendiente_revision');
  expect(transicion('rechazado', 'adjuntar')).toBe('pendiente_revision');
  expect(transicion('pendiente_revision', 'rechazar')).toBe('rechazado');
  expect(() => transicion('pendiente_revision', 'aprobar')).toThrow(expect.objectContaining({ code: 'INCIERTO' }));
  expect(() => transicion('pagado', 'rechazar')).toThrow(expect.objectContaining({ code: 'CONFLICTO' }));
  expect(() => transicion('incierto', 'adjuntar')).toThrow(expect.objectContaining({ code: 'CONFLICTO' }));
});

test('las rutas de transferencia y configuración permanecen cerradas sin dependencias', async () => {
  const app = createApp();
  for (const [method, url] of [
    ['post', '/api/pagos/transferencia'],
    ['post', `/api/pagos/transferencia/${pedidoId}/comprobante`],
    ['post', `/api/pagos/transferencia/${pedidoId}/revision`],
    ['get', '/api/pagos/transferencias/pendientes'],
    ['get', '/api/pagos/configuracion-bancaria'],
    ['put', '/api/pagos/configuracion-bancaria']
  ]) {
    const response = await request(app)[method](url);
    expect(response.status).toBe(503);
    expect(response.headers['cache-control']).toBe('no-store');
  }
});
