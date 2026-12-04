'use strict';

const { createAuthorization } = require('../catalogo/authorization');

function createCatalogProxy({ port = 4002, gatewayPort = 4000, origins = [], fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido');
  const authorize = createAuthorization({ gatewayPort, origins, fetchImpl });
  const staff = authorize(['administrador', 'cajero']);
  const admin = authorize(['administrador'], true);
  const adminRead = authorize(['administrador']);
  return async (req, res) => {
    const path = req.path;
    if (path === '/favoritos' || path.startsWith('/favoritos/')) return res.status(503).json({ error: 'Servicio no disponible' });
    const auth = req.method !== 'GET' ? admin :
      /^\/inventario\/[^/]+\/movimientos\/?$/.test(path) ? adminRead :
        (path === '/inventario' || path === '/inventario/' ||
         ((path === '/productos' || path === '/productos/') && (req.query.bajo !== undefined || req.query.incluir_inactivos !== undefined))) ? staff : null;
    const forward = async () => {
      const headers = {};
      for (const name of ['cookie', 'origin', 'x-csrf-token']) if (req.get(name)) headers[name] = req.get(name);
      const init = { method: req.method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000) };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        headers['content-type'] = 'application/json';
        init.body = JSON.stringify(req.body === undefined ? {} : req.body);
      }
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}${req.originalUrl}`, init);
        const body = await response.text();
        res.set('Cache-Control', 'no-store');
        res.type('application/json');
        return res.status(response.status).send(body);
      } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    };
    return auth ? auth(req, res, forward) : forward();
  };
}
module.exports = { createCatalogProxy };
