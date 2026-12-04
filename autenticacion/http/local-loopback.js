'use strict';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Solo identifica el ámbito compartido de esta máquina, no al navegador.
// Nunca lee cabeceras ni acepta conexiones de red externas.
function canonicalizeLocalIp(ip) {
  if (!LOOPBACK.has(ip)) throw new Error('Conexión local requerida');
  return '127.0.0.1';
}

function localClientIp(req) {
  return canonicalizeLocalIp(req && req.socket && req.socket.remoteAddress);
}

function localModeEnabled(env) {
  return Boolean(env && env.NODE_ENV === 'development' &&
    env.AUTH_RF01_ENABLED === 'true' && env.AUTH_LOCAL_LOOPBACK_ONLY === 'true');
}

module.exports = { canonicalizeLocalIp, localClientIp, localModeEnabled };
