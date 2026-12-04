'use strict';

const { createAuthorization } = require('../catalogo/authorization');
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const READ = new RegExp(`^/pedido/${UUID}$`);
const REVISION = new RegExp(`^/transferencia/${UUID}/revision$`);
function createPagosProxy({ port = 4004, gatewayPort = 4000, origins = [], fetchImpl = fetch, efectivoEnabled = true, configuracionBancariaEnabled = false, transferenciaEnabled = false, resumenEnabled = false } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido');
  const auth = createAuthorization({ gatewayPort, origins, fetchImpl });
  const write = auth(['administrador'], true);
  const read = auth(['administrador', 'cliente']);
  const adminRead = auth(['administrador']);
  const clienteWrite = auth(['cliente'], true);
  return (req, res) => {
    res.set('Cache-Control', 'no-store');
    const middleware = resumenEnabled && req.method === 'GET' && req.path === '/resumen' ? adminRead :
      efectivoEnabled && req.method === 'POST' && req.path === '/efectivo' ? write :
      transferenciaEnabled && req.method === 'POST' && req.path === '/transferencia' ? clienteWrite :
      transferenciaEnabled && req.method === 'GET' && req.path === '/transferencias/pendientes' ? auth(['administrador']) :
      transferenciaEnabled && req.method === 'POST' && REVISION.test(req.path) ? write :
      efectivoEnabled && req.method === 'GET' && READ.test(req.path) ? read :
      configuracionBancariaEnabled && req.path === '/configuracion-bancaria' && req.method === 'GET' ? read :
      configuracionBancariaEnabled && req.path === '/configuracion-bancaria' && req.method === 'PUT' ? write : null;
    if (!middleware) return res.status(503).json({ error: 'Servicio no disponible' });
    return middleware(req, res, async () => {
      const headers = {};
      for (const name of ['cookie', 'origin', 'x-csrf-token']) if (req.get(name)) headers[name] = req.get(name);
      const init = { method: req.method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
      if (req.method === 'POST' || req.method === 'PUT') { headers['content-type'] = 'application/json'; init.body = JSON.stringify(req.body); }
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}${req.originalUrl}`, init);
        return res.set('Cache-Control', 'no-store').status(response.status).type('application/json').send(await response.text());
      } catch (_) { return res.status(503).json({ error: 'Resultado por confirmar', incierto: true }); }
    });
  };
}
module.exports = { createPagosProxy };
