'use strict';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function createCatalogoPresencialClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || !serviceAuth || typeof serviceAuth.token !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  async function call(method, clave, action, actorId) {
    if (typeof clave !== 'string' || !UUID.test(clave)) return { kind: 'unknown' };
    try {
      const headers = { 'x-service-token': serviceAuth.token() };
      const init = { method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
      if (method === 'POST') { headers['content-type'] = 'application/json'; init.body = JSON.stringify({ actorId }); }
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/catalogo/ventas-presenciales/${clave}${action ? `/${action}` : ''}`, init);
      if (response.status !== 200) return { kind: 'unknown' };
      const data = await response.json(); const r = data && data.reserva;
      if (!r || r.id !== clave) return { kind: 'unknown' };
      if (action === 'proteger') return r.protegida === true ? { kind: 'ok', reserva: r } : { kind: 'unknown' };
      if (action === 'consumir') return r.estado === 'consumida' ? { kind: 'ok', reserva: r } : { kind: 'unknown' };
      if (!['reservada', 'consumida', 'liberada'].includes(r.estado) || typeof r.protegida !== 'boolean' || (r.estado === 'liberada' && r.protegida)) return { kind: 'unknown' };
      return { kind: 'ok', reserva: r };
    } catch (_) { return { kind: 'unknown' }; }
  }
  return Object.freeze({ consultar: (clave) => call('GET', clave), proteger: (clave, actorId) => call('POST', clave, 'proteger', actorId), consumir: (clave, actorId) => call('POST', clave, 'consumir', actorId) });
}
module.exports = { createCatalogoPresencialClient };
