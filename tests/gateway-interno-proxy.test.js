'use strict';

const request = require('supertest');
const { createApp } = require('../gateway/app');
const { createInternoProxy } = require('../gateway/interno-proxy');

const ID = '39d087fa-3a4e-4301-9ae8-3a91de080b6e';

// Respuesta mínima con la forma que consume el proxy.
const reply = ({ status = 200, body = '{}' } = {}) => ({ status, text: async () => body });

function compose({ fetchImpl = jest.fn().mockResolvedValue(reply()), valid = true } = {}) {
  const serviceAuth = { valid: jest.fn().mockReturnValue(valid) };
  const app = createApp(undefined, null, null, null,
    createInternoProxy({ port: 4002, serviceAuth, fetchImpl }));
  return { app, serviceAuth, fetchImpl };
}

describe('proxy interno del Gateway hacia Catálogo', () => {
  it('compone el destino sin duplicar `/catalogo` y conserva el estado final', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(reply({
      status: 404, body: '{"error":"No encontrado","codigo":"NO_EXISTE"}'
    }));
    const { app } = compose({ fetchImpl });

    const result = await request(app)
      .get(`/api/interno/catalogo/reservas/${ID}`)
      .set('x-service-token', 'v1.pedidos.1700000000000.0123456789abcdef0123456789abcdef.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef')
      .expect(404);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe(`http://127.0.0.1:4002/api/catalogo/interno/reservas/${ID}`);
    expect(result.body).toEqual({ error: 'No encontrado', codigo: 'NO_EXISTE' });
  });

  it('reenvía el cuerpo JSON de una creación y valida el token sin consumir el nonce', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(reply({ status: 201, body: '{"id":"x"}' }));
    const { app, serviceAuth } = compose({ fetchImpl });
    const token = 'v1.pedidos.1700000000000.0123456789abcdef0123456789abcdef.0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const body = { reservaId: ID, actorId: '3', motivo: 'pedido:1', items: [{ productoId: '1', cantidad: 2 }] };

    await request(app)
      .post('/api/interno/catalogo/reservas')
      .set('x-service-token', token)
      .send(body)
      .expect(201);

    expect(serviceAuth.valid).toHaveBeenCalledWith(token, { replay: false });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:4002/api/catalogo/interno/reservas');
    expect(init).toEqual(expect.objectContaining({ method: 'POST', redirect: 'error', cache: 'no-store' }));
    expect(init.headers).toEqual({ 'x-service-token': token, 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual(body);
  });

  it('rechaza métodos fuera de GET/POST sin contactar Catálogo', async () => {
    const { app, fetchImpl } = compose();
    await request(app).put(`/api/interno/catalogo/reservas/${ID}`).send({}).expect(503);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rechaza un token inválido sin contactar Catálogo', async () => {
    const { app, fetchImpl } = compose({ valid: false });
    const result = await request(app)
      .get(`/api/interno/catalogo/reservas/${ID}`)
      .set('x-service-token', 'invalido')
      .expect(401);
    expect(result.body).toEqual({ error: 'No autorizado' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('cierra rutas internas ajenas al contrato de reservas', async () => {
    const { app, fetchImpl } = compose();
    await request(app).get('/api/interno/catalogo/productos').set('x-service-token', 'v1').expect(503);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('responde 503 si Catálogo no está disponible', async () => {
    const fetchImpl = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'));
    const { app } = compose({ fetchImpl });
    const result = await request(app)
      .get(`/api/interno/catalogo/reservas/${ID}`)
      .set('x-service-token', 'v1')
      .expect(503);
    expect(result.body).toEqual({ error: 'Servicio no disponible' });
  });
});
