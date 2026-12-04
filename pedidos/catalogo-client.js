'use strict';

function createCatalogClient({ gatewayPort = 4000, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  return async (id) => {
    const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/catalogo/productos/${id}`, {
      method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000)
    });
    if (response.status === 404 || response.status === 401 || response.status === 403) return null;
    if (response.status !== 200) throw new Error('Catálogo no disponible');
    const body = await response.json();
    const item = body && body.item;
    if (!item || item.id !== id || item.activo !== true || typeof item.nombre !== 'string' ||
        !Number.isInteger(item.stockDisponible) || item.stockDisponible < 0 || typeof item.precio !== 'string') throw new Error('Catálogo inválido');
    return item;
  };
}
module.exports = { createCatalogClient };
