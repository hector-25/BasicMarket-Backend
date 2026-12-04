'use strict';

function createPedidosCobroClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || !serviceAuth || typeof serviceAuth.token !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  async function call(action, actor, pedidoId, clave) {
    try {
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/pedidos/cobro/${encodeURIComponent(pedidoId)}/${action}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-service-token': serviceAuth.token() },
        body: JSON.stringify({ actor, clave }), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (response.status === 403) throw Object.assign(new Error(), { code: 'DENEGADO' });
      if (response.status === 409) throw Object.assign(new Error(), { code: 'CONFLICTO' });
      if (response.status !== 200) throw new Error();
      const body = await response.json();
      if (!body || !body.resultado || typeof body.resultado !== 'object') throw new Error();
      return body.resultado;
    } catch (e) { if (['DENEGADO', 'CONFLICTO'].includes(e.code)) throw e; throw Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); }
  }
  return Object.freeze({ retener: (a, id, k) => call('retener', a, id, k), registrar: (a, id, k) => call('registrar', a, id, k), ver: (a, id) => call('consultar', a, id, null) });
}
module.exports = { createPedidosCobroClient };
