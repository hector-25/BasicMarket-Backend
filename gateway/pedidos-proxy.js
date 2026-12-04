'use strict';

const { createAuthorization } = require('../catalogo/authorization');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function createPedidosProxy({ port = 4003, gatewayPort = 4000, origins = [], fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido');
  const authorize = createAuthorization({ gatewayPort, origins, fetchImpl });
  const read = authorize(['cliente']);
  const write = authorize(['cliente'], true);
  const anyUser = authorize(['cliente', 'administrador', 'cajero']);
  const cancel = authorize(['cliente', 'administrador'], true);
  const staff = authorize(['administrador', 'cajero'], true);
  const admin = authorize(['administrador'], true);
  const adminRead = authorize(['administrador']);

  // Autorización por ruta en el borde; el servicio de Pedidos vuelve a validar
  // identidad y rol contra Auth y aplica las reglas de propiedad.
  function route(method, path) {
    const id = path.length === 37 && UUID.test(path.slice(1));
    if (path === '/resumen' && method === 'GET') return adminRead;
    if (path === '/configuracion' && method === 'GET') return adminRead;
    if (path === '/configuracion' && method === 'PUT') return admin;
    if (path === '/carrito' && method === 'GET') return read;
    if (path === '/carrito' && method === 'DELETE') return write;
    if (path === '/carrito/cupon' && method === 'POST') return write;
    if (path === '/carrito/items' && method === 'POST') return write;
    if (/^\/carrito\/items\/[^/]+$/.test(path) && ['PUT', 'DELETE'].includes(method)) return write;
    if (path === '/' && method === 'POST') return write;
    if (path === '/' && method === 'GET') return anyUser;
    if (id && method === 'GET') return anyUser;
    if (id && method === 'POST') return null;
    if (/^\/[0-9a-f-]{36}\/cancelar$/.test(path) && method === 'POST') return cancel;
    if (/^\/[0-9a-f-]{36}\/estado$/.test(path) && method === 'POST') return staff;
    if (/^\/[0-9a-f-]{36}\/reconciliar$/.test(path) && method === 'POST') return admin;
    return null;
  }

  return (req, res) => {
    const path = req.path.replace(/\/+$/, '') || '/';
    const auth = route(req.method, path);
    if (!auth) return res.status(503).json({ error: 'Servicio no disponible' });
    return auth(req, res, async () => {
      const headers = {};
      for (const name of ['cookie', 'origin', 'x-csrf-token']) if (req.get(name)) headers[name] = req.get(name);
      const init = { method: req.method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        headers['content-type'] = 'application/json';
        init.body = JSON.stringify(req.body === undefined ? {} : req.body);
      }
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}${req.originalUrl}`, init);
        res.set('Cache-Control', 'no-store');
        return res.status(response.status).type('application/json').send(await response.text());
      } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    });
  };
}
module.exports = { createPedidosProxy };
