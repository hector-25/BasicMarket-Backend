'use strict';
function createFuentes({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || !serviceAuth || typeof serviceAuth.token !== 'function' || typeof fetchImpl !== 'function') throw Error('Configuración inválida');
  async function get(path, query = {}) {
    const params = new URLSearchParams(query).toString();
    const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/reportes/${path}${params ? `?${params}` : ''}`, { headers: { 'x-service-token': serviceAuth.token() }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (response.status !== 200 || !(response.headers.get('content-type') || '').startsWith('application/json')) throw Error('Fuente no disponible');
    return response.json();
  }
  return Object.freeze({
    inventario: () => get('catalogo/inventario'),
    pedidos: (p) => get('pedidos', { desde: p.desde, hasta: p.hasta }),
    pagos: (p) => get('pagos', { desde: p.desde, hasta: p.hasta }),
    lookup: (ids) => get('pedidos/lookup', { ids: ids.join(',') })
  });
}
module.exports = { createFuentes };
