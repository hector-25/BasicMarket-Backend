'use strict';

const net = require('node:net');
const os = require('node:os');

function readGatewayHosts(env, interfaces = os.networkInterfaces()) {
  const host = env.GATEWAY_HOST === undefined ? '127.0.0.1' : env.GATEWAY_HOST;
  if (host === '127.0.0.1') return [host];
  if (env.NODE_ENV !== 'development' || net.isIP(host) !== 4) throw new Error('GATEWAY_HOST inválido');
  const [a, b] = host.split('.').map(Number);
  if (!(a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))) {
    throw new Error('GATEWAY_HOST debe ser IPv4 privada');
  }
  const local = Object.values(interfaces).flat().some((entry) => entry && !entry.internal && entry.family === 'IPv4' && entry.address === host);
  if (!local) throw new Error('GATEWAY_HOST no pertenece a una interfaz local');
  return ['127.0.0.1', host];
}

async function listenGateway(app, port, hosts) {
  const servers = [];
  let closing;
  function close() {
    if (!closing) closing = Promise.all(servers.map((server) => new Promise((resolve) => server.close(() => resolve()))));
    return closing;
  }
  try {
    for (const host of hosts) {
      const server = await new Promise((resolve, reject) => {
        const candidate = app.listen(port, host);
        candidate.once('error', reject);
        candidate.once('listening', () => {
          candidate.removeListener('error', reject);
          resolve(candidate);
        });
      });
      servers.push(server);
      server.on('error', () => { process.exitCode = 1; void close(); });
    }
  } catch (error) {
    await close();
    throw error;
  }
  return { servers, close };
}

module.exports = { readGatewayHosts, listenGateway };
