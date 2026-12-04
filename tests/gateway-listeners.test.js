'use strict';

const net = require('node:net');
const os = require('node:os');
const request = require('supertest');
const { createApp } = require('../gateway/app');
const { createInternoProxy } = require('../gateway/interno-proxy');
const { readGatewayHosts, listenGateway } = require('../gateway/listeners');

const interfaces = { wifi: [{ address: '192.168.1.20', family: 'IPv4', internal: false }] };

describe('configuración del Gateway LAN', () => {
  it('usa loopback por defecto en cualquier entorno', () => {
    expect(readGatewayHosts({ NODE_ENV: 'production' }, interfaces)).toEqual(['127.0.0.1']);
  });
  it('acepta una IPv4 privada local solo en development', () => {
    expect(readGatewayHosts({ NODE_ENV: 'development', GATEWAY_HOST: '192.168.1.20' }, interfaces)).toEqual(['127.0.0.1', '192.168.1.20']);
    expect(() => readGatewayHosts({ NODE_ENV: 'production', GATEWAY_HOST: '192.168.1.20' }, interfaces)).toThrow();
    expect(() => readGatewayHosts({ GATEWAY_HOST: '192.168.1.20' }, interfaces)).toThrow();
  });
  it.each(['', '0.0.0.0', '::', 'localhost', '8.8.8.8', '169.254.1.1', '127.0.0.2', '192.168.1.21', '192.168.001.20'])('rechaza %s', (host) => {
    expect(() => readGatewayHosts({ NODE_ENV: 'development', GATEWAY_HOST: host }, interfaces)).toThrow();
  });
  it('rechaza interfaces loopback o no asignadas', () => {
    expect(() => readGatewayHosts({ NODE_ENV: 'development', GATEWAY_HOST: '192.168.1.20' }, { x: [{ address: '192.168.1.20', family: 'IPv4', internal: true }] })).toThrow();
  });
});

describe('listeners del Gateway', () => {
  it('mantiene loopback e impide usar rutas internas sin autorización', async () => {
    const privateIp = Object.values(os.networkInterfaces()).flat().find((entry) => entry && !entry.internal && entry.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address));
    const hosts = privateIp ? readGatewayHosts({ NODE_ENV: 'development', GATEWAY_HOST: privateIp.address }) : ['127.0.0.1'];
    const fetchImpl = jest.fn();
    const app = createApp(undefined, null, null, null, createInternoProxy({ port: 4002, serviceAuth: { valid: () => false }, fetchImpl }));
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    const listeners = await listenGateway(app, port, hosts);
    try {
      for (const host of hosts) {
        await request(`http://${host}:${port}`).get('/health').expect(200);
        await request(`http://${host}:${port}`).get('/api/interno/catalogo/reservas/39d087fa-3a4e-4301-9ae8-3a91de080b6e').set('X-Forwarded-For', '127.0.0.1').expect(host === '127.0.0.1' ? 401 : 403);
        await request(`http://${host}:${port}`).post('/api/interno/pedidos/cobro/prueba').set('X-Forwarded-For', '127.0.0.1').send({}).expect(host === '127.0.0.1' ? 503 : 403);
        if (host !== '127.0.0.1') {
          for (const path of ['/api/catalogo/interno/reservas', '/api/pedidos/interno/cobro', '/api/pagos/interno', '/API/INTERNO/catalogo']) {
            await request(`http://${host}:${port}`).get(path).set('X-Forwarded-For', '127.0.0.1').expect(403);
          }
        }
      }
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { await listeners.close(); }
  });

  it('permite al tráfico interno loopback autenticado llegar al proxy', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200, text: async () => '{}' });
    const app = createApp(undefined, null, null, null, createInternoProxy({ port: 4002, serviceAuth: { valid: () => true }, fetchImpl }));
    const listeners = await listenGateway(app, 0, ['127.0.0.1']);
    try {
      await request(`http://127.0.0.1:${listeners.servers[0].address().port}`)
        .get('/api/interno/catalogo/reservas/39d087fa-3a4e-4301-9ae8-3a91de080b6e')
        .set('x-service-token', 'prueba').expect(200);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally { await listeners.close(); }
  });

  it('cierra el primer listener si falla el segundo', async () => {
    const app = createApp();
    const probe = net.createServer();
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const port = probe.address().port;
    await new Promise((resolve) => probe.close(resolve));
    await expect(listenGateway(app, port, ['127.0.0.1', '203.0.113.1'])).rejects.toThrow();
    await new Promise((resolve, reject) => {
      const check = net.createServer().once('error', reject).listen(port, '127.0.0.1', () => check.close(resolve));
    });
  });
});
