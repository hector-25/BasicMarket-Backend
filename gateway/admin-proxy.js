'use strict';
const { createAuthorization } = require('../catalogo/authorization');

function createAdminProxy({ port = 4001, gatewayPort = 4000, origins = [], fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido');
  const authorize = createAuthorization({ gatewayPort, origins, fetchImpl });
  const admin = authorize(['administrador']);
  const adminWrite = authorize(['administrador'], true);
  return (req, res) => {
    res.set('Cache-Control', 'no-store');
    const read = req.method === 'GET' && /^\/usuarios(?:\/(?:resumen|[1-9][0-9]{0,19}))?\/?$/.test(req.path);
    const write = (req.method === 'POST' && /^\/usuarios\/?$/.test(req.path)) || (req.method === 'PATCH' && /^\/usuarios\/[1-9][0-9]{0,19}\/?$/.test(req.path));
    if (!read && !write) return res.status(503).json({ error: 'Servicio no disponible' });
    return (write ? adminWrite : admin)(req, res, async () => {
      try {
        const headers = {};
        for (const name of ['cookie', 'origin', 'x-csrf-token']) if (req.get(name)) headers[name] = req.get(name);
        const init = { method: req.method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
        if (write) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(req.body === undefined ? {} : req.body); }
        const response = await fetchImpl(`http://127.0.0.1:${port}${req.originalUrl}`, init);
        return res.status(response.status).type('application/json').send(await response.text());
      } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    });
  };
}
module.exports = { createAdminProxy };
