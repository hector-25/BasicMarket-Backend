'use strict';

const { periodo } = require('../reportes/periodo');

function createReportesInternoProxy({ catalogoPort = 4002, pagosPort = 4004, pedidosPort = 4003, serviceAuth, fetchImpl = fetch } = {}) {
  if (![catalogoPort, pagosPort, pedidosPort].every((port) => Number.isInteger(port) && port >= 1 && port <= 65535) || !serviceAuth || typeof serviceAuth.valid !== 'function' || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.originalUrl.length > 4096) return res.status(414).json({ error: 'Solicitud demasiado larga' });
    const rutas = {
      '/reportes/catalogo/inventario': [catalogoPort, '/api/catalogo/interno/reporte-inventario', false],
      '/reportes/pagos': [pagosPort, '/api/interno/pagos/reporte', true],
      '/reportes/pedidos': [pedidosPort, '/api/interno/pedidos/reporte', true],
      '/reportes/pedidos/lookup': [pedidosPort, '/api/interno/pedidos/reporte-lookup', 'lookup']
    };
    const ruta = rutas[req.path];
    if (req.method !== 'GET' || !ruta) return res.status(503).json({ error: 'Servicio no disponible' });
    const token = req.get('x-service-token');
    if (!serviceAuth.valid(token, { replay: false })) return res.status(401).json({ error: 'No autorizado' });
    if (ruta[2] === 'lookup' ? Object.keys(req.query).join(',') !== 'ids' || typeof req.query.ids !== 'string' || !/^[0-9a-f,-]{36,3699}$/.test(req.query.ids) : ruta[2] ? !periodo(req.query) : Object.keys(req.query).length) return res.status(400).json({ error: 'Datos inválidos' });
    try {
      const query = ruta[2] === 'lookup' ? `?${new URLSearchParams({ ids: req.query.ids })}` : ruta[2] ? `?${new URLSearchParams({ desde: req.query.desde, hasta: req.query.hasta })}` : '';
      const response = await fetchImpl(`http://127.0.0.1:${ruta[0]}${ruta[1]}${query}`, { headers: { 'x-service-token': token }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!(response.headers.get('content-type') || '').startsWith('application/json')) throw new Error('Respuesta inválida');
      return res.status(response.status).type('application/json').send(await response.text());
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  };
}
module.exports = { createReportesInternoProxy };
