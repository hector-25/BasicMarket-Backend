'use strict';

const crypto = require('node:crypto');
const request = require('supertest');
const { createApp } = require('./app');
const { createInternoProxy } = require('./interno-proxy');
const { createServiceAuth } = require('../interno/servicio');

const path = '/api/interno/catalogo/reservas/39d087fa-3a4e-4301-9ae8-3a91de080b6e';

// Simulación explícita de direcciones del socket: permite cubrir en cualquier
// sistema el caso Windows remoto loopback con destino a la interfaz LAN.
function simulated(app, local, remote) {
  return (req, res) => {
    Object.defineProperty(req.socket, 'localAddress', { value: local, configurable: true });
    Object.defineProperty(req.socket, 'remoteAddress', { value: remote, configurable: true });
    return app(req, res);
  };
}

test.each([
  ['192.168.1.20', '127.0.0.1'],
  ['127.0.0.1', '192.168.1.20'],
  [undefined, '127.0.0.1'],
  ['127.0.0.1', undefined]
])('rechaza socket local=%s remoto=%s aun con HMAC válido y X-Forwarded-For', async (local, remote) => {
  const auth = createServiceAuth({ key: crypto.randomBytes(32).toString('hex') });
  const fetchImpl = jest.fn();
  const app = createApp(undefined, null, null, null, createInternoProxy({ serviceAuth: auth, fetchImpl }));
  await request(simulated(app, local, remote)).get(path)
    .set('x-service-token', auth.token()).set('X-Forwarded-For', '127.0.0.1').expect(403);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test.each(['127.0.0.1', '::1', '::ffff:127.0.0.1'])('requiere HMAC auténtico incluso con ambos extremos %s', async (address) => {
  const auth = createServiceAuth({ key: crypto.randomBytes(32).toString('hex') });
  const fetchImpl = jest.fn(async () => ({ status: 200, text: async () => '{}' }));
  const app = simulated(createApp(undefined, null, null, null, createInternoProxy({ serviceAuth: auth, fetchImpl })), address, address);
  await request(app).get(path).expect(401);
  await request(app).get(path).set('x-service-token', auth.token()).expect(200);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});
