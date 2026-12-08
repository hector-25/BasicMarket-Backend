'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function incierto() { return Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); }

// Solo consulta a través del Gateway local; ningún resultado negativo demuestra
// ausencia de cobro. El llamador comprueba identidad y estado irreversible.
function createPagosClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      !serviceAuth || typeof serviceAuth.token !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  async function consultar(clave) {
    if (typeof clave !== 'string' || !UUID.test(clave)) throw Object.assign(new Error('Datos inválidos'), { code: 'INVALIDO' });
    try {
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/pagos/ventas-presenciales/${clave}`, {
        method: 'GET', headers: { 'x-service-token': serviceAuth.token() }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      if (response.status !== 200) throw incierto();
      const body = await response.json();
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).sort().join(',') !== 'clave,estado,irreversible,reservaId' ||
          body.clave !== clave || body.reservaId !== clave ||
          !['preparado', 'incierto', 'pagado'].includes(body.estado) || typeof body.irreversible !== 'boolean') throw incierto();
      return body;
    } catch (_) { throw incierto(); }
  }
  return Object.freeze({ consultar });
}
module.exports = { createPagosClient };
