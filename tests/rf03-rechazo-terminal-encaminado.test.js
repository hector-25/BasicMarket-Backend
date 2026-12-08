'use strict';

const express = require('express');
const request = require('supertest');
const { randomBytes } = require('node:crypto');
const { createServiceAuth } = require('../interno/servicio');
const { createReservas } = require('../catalogo/reservas');
const { createReservationsRouter } = require('../catalogo/reservas/http');
const { createInternoProxy } = require('../gateway/interno-proxy');
const { crearClienteReservasBloqueoCandidato } = require('../pedidos/composicion-bloqueo-candidata');
const { createReservasClient } = require('../pedidos/reservas-client');

const input = { id: '11111111-1111-4111-8111-111111111111', actorId: '7', motivo: 'pedido', metodo: 'efectivo', items: [{ productoId: '1', cantidad: 1 }] };

function bridge(app) {
  return async (url, init) => {
    let r = request(app)[init.method.toLowerCase()](new URL(url).pathname);
    for (const [key, value] of Object.entries(init.headers)) r = r.set(key, value);
    if (init.body) r = r.send(JSON.parse(init.body));
    const response = await r;
    return { status: response.status, json: async () => response.body, text: async () => response.text };
  };
}

function setup(enabled = true) {
  const key = randomBytes(32).toString('hex');
  const auth = () => createServiceAuth({ key, service: 'pedidos' });
  let claim;
  const store = { get: jest.fn(), transaction: async (work) => {
    let local = claim;
    const value = await work({ claim: async (id, hash) => { if (local) return local; local = { hash }; return null; },
      lockProduct: async () => ({ activo: true, disponible: 0, reservado: 0, precio: '1.25' }),
      finishClaim: async (id, hash, result) => { local = { hash, result }; },
      lockReservation: jest.fn() });
    claim = local;
    return value;
  } };
  const catalog = express().use('/api/catalogo/interno', createReservationsRouter({ serviceAuth: auth(), reservas: createReservas(store),
    reservasTerminal: enabled ? createReservas(store, { rechazoTerminalCandidato: true }) : null }));
  const gateway = express().use(express.json()).use('/api/interno', createInternoProxy({ serviceAuth: auth(), fetchImpl: bridge(catalog) }));
  const params = { gatewayPort: 4000, serviceAuth: auth(), fetchImpl: bridge(gateway) };
  return { gateway, params, candidate: crearClienteReservasBloqueoCandidato({ env: { RF03_BLOQUEO_CARRITO_CANDIDATO: 'true' }, ...params }) };
}

test('la petición autenticada pasa por Gateway y devuelve rechazo terminal solo en modo candidato', async () => {
  const s = setup();
  await expect(s.candidate.crear(input)).resolves.toEqual({ kind: 'terminal', code: 'STOCK' });
  await expect(s.candidate.crear(input)).resolves.toEqual({ kind: 'terminal', code: 'STOCK' });
  await expect(s.candidate.crear({ ...input, motivo: 'otro' })).resolves.toEqual({ kind: 'conflict', code: 'CONFLICTO' });
  await request(s.gateway).post('/api/interno/catalogo/reservas').set('x-rf03-rechazo-terminal', '1').send(input).expect(401);
});

test('servidor sin opt-in falla cerrado y el cliente legado no cambia su contrato', async () => {
  const s = setup(false);
  await expect(s.candidate.crear(input)).resolves.toEqual({ kind: 'unknown' });
  await expect(createReservasClient(s.params).crear(input)).resolves.toEqual({ kind: 'conflict', code: 'STOCK' });
  expect(crearClienteReservasBloqueoCandidato({ env: {}, ...s.params })).toBeNull();
});

test('respuesta terminal ambigua o identidad distinta no se convierte en evidencia', async () => {
  for (const body of [{ codigo: 'RECHAZO_RESERVA_TERMINAL', reservaId: 'otro', motivo: 'STOCK' },
    { codigo: 'RECHAZO_RESERVA_TERMINAL', reservaId: input.id, motivo: 'STOCK', extra: true }, {}]) {
    const client = createReservasClient({ serviceAuth: { token: () => 'irrelevante' }, rechazoTerminalCandidato: true,
      fetchImpl: async () => ({ status: 409, json: async () => body }) });
    expect((await client.crear(input)).kind).toBe('conflict');
  }
});
