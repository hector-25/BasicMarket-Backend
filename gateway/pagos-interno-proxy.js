'use strict';
const PATH = /^\/pedidos\/cobro\/([0-9a-f-]{36})\/(retener|registrar|consultar)$/;
function createPagosInternoProxy({ port = 4003, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !serviceAuth || typeof serviceAuth.valid !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  return async (req, res) => {
    const match = PATH.exec(req.path);
    if (req.method !== 'POST' || !match) return res.status(503).json({ error: 'Servicio no disponible' });
    const token = req.get('x-service-token');
    if (!serviceAuth.valid(token, { replay: false })) return res.status(401).json({ error: 'No autorizado' });
    try {
      const response = await fetchImpl(`http://127.0.0.1:${port}/api/pedidos/interno/cobro/${match[1]}/${match[2]}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-service-token': token }, body: JSON.stringify(req.body),
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
      });
      return res.set('Cache-Control', 'no-store').status(response.status).type('application/json').send(await response.text());
    } catch (_) { return res.status(503).json({ error: 'Resultado por confirmar', incierto: true }); }
  };
}
module.exports = { createPagosInternoProxy };
