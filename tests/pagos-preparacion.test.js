'use strict';

const request = require('supertest');
const { createApp: createGateway } = require('../gateway/app');
const { createApp } = require('../pagos/app');
const { createPayPhoneAdapter } = require('../pagos/adaptadores/payphone');

describe('Pagos: barrera preliminar', () => {
  test.each(['get', 'post', 'put', 'delete'])('Gateway rechaza %s sin sesión ni acceso al servicio', async (method) => {
    const response = await request(createGateway())[method]('/api/pagos/cualquier-ruta');
    expect(response.status).toBe(503);
    expect(response.body).toEqual({ error: 'Servicio no disponible' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test.each(['get', 'post', 'put', 'delete'])('servicio rechaza %s incluso con datos inválidos', async (method) => {
    const response = await request(createApp())[method]('/api/pagos').send({ importe: -1 });
    expect(response.status).toBe(503);
    expect(response.headers['cache-control']).toBe('no-store');
  });

  test('PayPhone no inicia ni confirma una operación', async () => {
    const provider = createPayPhoneAdapter();
    await expect(provider.iniciar()).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
    await expect(provider.consultar()).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  });
});
