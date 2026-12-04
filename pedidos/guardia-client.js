'use strict';
function createGuardiaClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || !serviceAuth || typeof serviceAuth.token !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  async function proteger(id) {
    try {
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/catalogo/reservas/${encodeURIComponent(id)}/proteger-cobro`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-service-token': serviceAuth.token() }, body: '{}',
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (response.status !== 200) throw new Error();
      const body = await response.json();
      if (!body || !body.reserva) throw new Error();
      return body.reserva;
    } catch (_) { throw Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); }
  }
  return Object.freeze({ proteger });
}
module.exports = { createGuardiaClient };
