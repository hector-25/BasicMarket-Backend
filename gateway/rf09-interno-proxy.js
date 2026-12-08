'use strict';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const PAY = new RegExp(`^/pagos/ventas-presenciales(?:/(${UUID}))?$`);
const GUARD = new RegExp(`^/pedidos/ventas-presenciales/(${UUID})/guardia$`);
const CATALOG = new RegExp(`^/catalogo/ventas-presenciales/(${UUID})(?:/(proteger|consumir))?$`);
function createRf09InternoProxy({ pedidosPort = 4003, pagosPort = 4004, catalogoPort = 4002, pedidosAuth, pagosAuth, catalogoAuth = null, fetchImpl = fetch } = {}) {
  if (![pedidosPort, pagosPort, catalogoPort].every((p) => Number.isInteger(p) && p > 0 && p <= 65535) ||
      !pedidosAuth || typeof pedidosAuth.valid !== 'function' || !pagosAuth || typeof pagosAuth.valid !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const pay = PAY.exec(req.path); const guard = GUARD.exec(req.path); const catalog = CATALOG.exec(req.path);
    const isPay = pay && ((req.method === 'POST' && !pay[1]) || (req.method === 'GET' && pay[1]));
    const isGuard = guard && req.method === 'GET';
    const isCatalog = catalog && ((req.method === 'GET' && !catalog[2]) || (req.method === 'POST' && catalog[2]));
    if (!isPay && !isGuard && !isCatalog) return res.status(503).json({ error: 'Servicio no disponible' });
    const token = req.get('x-service-token');
    const pedidoValid = (isPay || isCatalog) && pedidosAuth.valid(token, { replay: false });
    const catalogoValid = isPay && req.method === 'GET' && catalogoAuth && typeof catalogoAuth.valid === 'function' && catalogoAuth.valid(token, { replay: false });
    if (!pedidoValid && !catalogoValid && !(isGuard && pagosAuth.valid(token, { replay: false }))) return res.status(401).json({ error: 'No autorizado' });
    const port = isPay ? pagosPort : isCatalog ? catalogoPort : pedidosPort;
    const target = isPay ? `/api/interno/pagos/ventas-presenciales${pay[1] ? `/${pay[1]}` : ''}` : isCatalog ?
      `/api/catalogo/interno/ventas-presenciales/${catalog[1]}${catalog[2] ? `/${catalog[2]}` : ''}` : `/api/pedidos/interno/ventas-presenciales/${guard[1]}/guardia`;
    const headers = { 'x-service-token': token };
    const init = { method: req.method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
    if (req.method === 'POST') { headers['content-type'] = 'application/json'; init.body = JSON.stringify(req.body); }
    try { const response = await fetchImpl(`http://127.0.0.1:${port}${target}`, init); return res.status(response.status).type('application/json').send(await response.text()); }
    catch (_) { return res.status(503).json({ error: 'Resultado por confirmar', incierto: true }); }
  };
}
module.exports = { createRf09InternoProxy };
