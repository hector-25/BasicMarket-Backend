'use strict';

// Cliente interno hacia Notificaciones a través del Gateway. Se usa solo como
// efecto secundario best-effort: el llamador ignora el resultado y nunca
// revierte el pedido por un fallo de esta frontera.
function createNotificacionesClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      typeof fetchImpl !== 'function' || !serviceAuth || typeof serviceAuth.token !== 'function') {
    throw new Error('Configuración interna inválida');
  }
  async function notificar(input) {
    const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/notificaciones/eventos`, {
      method: 'POST',
      headers: { 'x-service-token': serviceAuth.token(), 'content-type': 'application/json' },
      body: JSON.stringify(input), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000)
    });
    if (response.status !== 200 && response.status !== 201) throw new Error('Notificación no registrada');
    return response.json();
  }
  return Object.freeze({ notificar });
}

module.exports = { createNotificacionesClient };
