'use strict';

// Cliente de la frontera interna Gateway–Catálogo. Distingue un resultado
// confirmado de uno incierto: un timeout nunca se interpreta como rollback.
function createReservasClient({ gatewayPort = 4000, serviceAuth, fetchImpl = fetch, rechazoTerminalCandidato = false } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      typeof fetchImpl !== 'function' || typeof rechazoTerminalCandidato !== 'boolean' || !serviceAuth || typeof serviceAuth.token !== 'function') {
    throw new Error('Configuración interna inválida');
  }
  async function call(method, path, payload) {
    const headers = { 'x-service-token': serviceAuth.token() };
    const terminal = rechazoTerminalCandidato && method === 'POST' && path === '';
    if (terminal) headers['x-rf03-rechazo-terminal'] = '1';
    const init = { method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
    if (method !== 'GET') {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(payload === undefined ? {} : payload);
    }
    let response;
    try {
      response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/catalogo/reservas${path}`, init);
    } catch (_) {
      return { kind: 'unknown' };
    }
    let body = null;
    try { body = await response.json(); } catch (_) { /* respuesta sin JSON */ }
    if (response.status >= 200 && response.status < 300) {
      const reserva = body && body.reserva;
      if (!reserva || typeof reserva.id !== 'string' || typeof reserva.estado !== 'string' ||
          !Array.isArray(reserva.items)) return { kind: 'unknown' };
      return { kind: 'ok', reserva };
    }
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 401 || response.status === 403) return { kind: 'denied' };
    if (response.status === 400) return { kind: 'invalid', code: body && body.codigo };
    if (response.status === 409) {
      if (terminal && body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 3 &&
          body.codigo === 'RECHAZO_RESERVA_TERMINAL' && payload && body.reservaId === payload.id && ['STOCK', 'PRECIO'].includes(body.motivo)) {
        return { kind: 'terminal', code: body.motivo };
      }
      return { kind: 'conflict', code: body && body.codigo };
    }
    // 5xx, 429 y respuestas inesperadas: el resultado es incierto.
    return { kind: 'unknown' };
  }
  return Object.freeze({
    crear: (reserva) => call('POST', '', reserva),
    consultar: (id) => call('GET', `/${encodeURIComponent(id)}`),
    confirmar: (id, actor) => call('POST', `/${encodeURIComponent(id)}/confirmar`, actor),
    liberar: (id, actor) => call('POST', `/${encodeURIComponent(id)}/liberar`, actor),
    consumir: (id, actor) => call('POST', `/${encodeURIComponent(id)}/consumir`, actor)
  });
}

module.exports = { createReservasClient };
