'use strict';
function createGuardiaPresencialClient({ serviceAuth, gatewayPort = 4000, fetchImpl = fetch } = {}) {
  if (!serviceAuth || typeof serviceAuth.token !== 'function' || !Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535) throw new Error('Configuración inválida');
  return Object.freeze({ async verificar({ clave }) {
    try {
      const r = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/pedidos/ventas-presenciales/${encodeURIComponent(clave)}/guardia`, {
        method: 'GET', headers: { 'x-service-token': serviceAuth.token() }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (r.status !== 200) throw new Error();
      const body = await r.json(); return body && body.guardia;
    } catch (_) { throw Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); }
  } });
}
module.exports = { createGuardiaPresencialClient };
