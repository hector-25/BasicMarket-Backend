'use strict';

const request = require('supertest');
const { createApp } = require('../notificaciones/app');
const { createNotificador } = require('../notificaciones/notificador');

const pedidoId = '11111111-1111-4111-8111-111111111111';

function memoryStore() {
  const rows = new Map();
  return {
    rows,
    async registrar(input) {
      if (rows.has(input.clave)) return { nueva: false, estado: rows.get(input.clave).estado };
      rows.set(input.clave, { ...input, estado: 'simulada' });
      return { nueva: true, estado: 'pendiente' };
    },
    async marcar(clave, estado) { rows.get(clave).estado = estado; return true; },
    async listar(clienteId) {
      return [...rows.values()].filter((row) => row.clienteId === clienteId)
        .map(({ canal, evento, estado, asunto, creadaEn = '2026-01-01T00:00:00.000000Z' }) => ({ canal, evento, estado, asunto, creadaEn }));
    }
  };
}

function setup() {
  const store = memoryStore();
  const adapters = { email: { enviar: async () => ({ simulado: true }) }, whatsapp: { enviar: async () => ({ simulado: true }) } };
  const notificador = createNotificador({ store, adapters });
  const serviceAuth = { middleware: (req, res, next) => next() };
  const authorize = () => (req, res, next) => { req.catalogoActor = { id: '7', rol: 'cliente' }; next(); };
  return { app: createApp({ notificador, store, serviceAuth, authorize }), store };
}

describe('API de Notificaciones', () => {
  test('registra un evento interno y deduplica reintentos', async () => {
    const { app } = setup();
    const first = await request(app).post('/api/notificaciones/interno/eventos').send({ evento: 'pedido_confirmado', pedidoId, clienteId: '7' });
    expect(first.status).toBe(201);
    expect(first.body.resultado.notificaciones).toHaveLength(2);
    const again = await request(app).post('/api/notificaciones/interno/eventos').send({ evento: 'pedido_confirmado', pedidoId, clienteId: '7' });
    expect(again.status).toBe(200);
    expect(again.body.resultado.notificaciones.every((item) => item.repetido)).toBe(true);
  });

  test('rechaza cuerpos incompletos y eventos desconocidos', async () => {
    const { app } = setup();
    expect((await request(app).post('/api/notificaciones/interno/eventos').send({ evento: 'pedido_confirmado' })).status).toBe(400);
    expect((await request(app).post('/api/notificaciones/interno/eventos').send({ evento: 'otro', pedidoId, clienteId: '7' })).status).toBe(400);
  });

  test('el cliente consulta solo su historial', async () => {
    const { app, store } = setup();
    await store.registrar({ clave: 'a'.repeat(64), pedidoId, clienteId: '7', evento: 'pedido_confirmado', canal: 'email', asunto: 'x', mensaje: 'y' });
    await store.registrar({ clave: 'b'.repeat(64), pedidoId, clienteId: '8', evento: 'pedido_confirmado', canal: 'email', asunto: 'x', mensaje: 'y' });
    const response = await request(app).get('/api/notificaciones');
    expect(response.status).toBe(200);
    expect(response.body.items).toHaveLength(1);
  });

  test('responde 503 cerrado sin notificador compuesto', async () => {
    const authorize = () => (req, res, next) => { req.catalogoActor = { id: '7', rol: 'cliente' }; next(); };
    const app = createApp({ authorize });
    expect((await request(app).post('/api/notificaciones/interno/eventos').send({ evento: 'pedido_confirmado', pedidoId, clienteId: '7' })).status).toBe(503);
    expect((await request(app).get('/api/notificaciones')).status).toBe(503);
  });
});
