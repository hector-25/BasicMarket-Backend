'use strict';

const ID = /^[1-9][0-9]{0,19}$/;

// Cliente de la frontera interna Gateway–Auth. Pedidos nunca lee la base de
// Autenticación: pregunta si la cuenta es un repartidor habilitado. Un timeout
// no se interpreta como habilitado ni como denegado: queda incierto.
function createRepartidorClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      typeof fetchImpl !== 'function' || !serviceAuth || typeof serviceAuth.token !== 'function') {
    throw new Error('Configuración interna inválida');
  }
  async function habilitado(id) {
    if (typeof id !== 'string' || !ID.test(id)) return { kind: 'invalid' };
    const init = { method: 'GET', headers: { 'x-service-token': serviceAuth.token() },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) };
    try {
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/auth/repartidores/${id}`, init);
      if (response.status === 404) return { kind: 'ok', habilitado: false };
      if (response.status !== 200) return { kind: 'unknown' };
      const body = await response.json();
      if (!body || typeof body.habilitado !== 'boolean') return { kind: 'unknown' };
      return { kind: 'ok', habilitado: body.habilitado };
    } catch (_) { return { kind: 'unknown' }; }
  }
  return Object.freeze({ habilitado });
}

module.exports = { createRepartidorClient };
