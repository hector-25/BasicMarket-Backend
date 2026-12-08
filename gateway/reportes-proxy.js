'use strict';
const { createAuthorization } = require('../catalogo/authorization');
function createReportesProxy({ port = 4006, gatewayPort = 4000, origins = [], fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof fetchImpl !== 'function') throw new Error('Puerto inválido');
  const admin = createAuthorization({ gatewayPort, origins, fetchImpl })(['administrador']);
  return (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET' || !['/', '/exportar'].includes(req.path)) return res.status(503).json({ error: 'Servicio no disponible' });
    return admin(req, res, async () => {
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}${req.originalUrl}`, { headers: { cookie: req.get('cookie') }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
        const type = response.headers.get('content-type') || '';
        if (type.startsWith('text/csv')) {
          if (req.path !== '/exportar' || response.status !== 200) throw new Error('Respuesta inválida');
          return res.status(200).type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="reportes.csv"').send(Buffer.from(await response.arrayBuffer()));
        }
        if (!type.startsWith('application/json')) throw new Error('Respuesta inválida');
        return res.status(response.status).type('application/json').send(await response.text());
      } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    });
  };
}
module.exports = { createReportesProxy };
