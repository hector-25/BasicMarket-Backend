'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function createPagosPresencialClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || !serviceAuth || typeof serviceAuth.token !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  async function call(method, path, payload) {
    const headers = { 'x-service-token': serviceAuth.token() };
    const init = { method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
    if (payload) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(payload); }
    try {
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/pagos/ventas-presenciales${path}`, init);
      if (response.status !== 200) return { kind: 'unknown' };
      const body = await response.json(); const p = body && body.pago;
      if (!p || typeof p.clave !== 'string' || !UUID.test(p.clave) || p.clave !== (payload ? payload.clave : path.slice(1)) ||
          typeof p.ventaId !== 'string' || !UUID.test(p.ventaId) || typeof p.cajaId !== 'string' || !UUID.test(p.cajaId) ||
          typeof p.cajeroId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(p.cajeroId) || p.reservaId !== p.clave ||
          typeof p.importeCentavos !== 'string' || !/^[1-9][0-9]*$/.test(p.importeCentavos) || p.estado !== 'pagado') return { kind: 'unknown' };
      if (payload && ['ventaId', 'cajaId', 'cajeroId'].some((key) => p[key] !== payload[key])) return { kind: 'unknown' };
      return { kind: 'ok', pago: p };
    } catch (_) { return { kind: 'unknown' }; }
  }
  return Object.freeze({
    cobrar: (input) => call('POST', '', input),
    consultar: (clave) => typeof clave === 'string' && UUID.test(clave) ? call('GET', `/${clave}`) : Promise.resolve({ kind: 'unknown' })
  });
}
module.exports = { createPagosPresencialClient };
