'use strict';

const { createServiceAuth } = require('../../interno/servicio');
const { createPagosClient } = require('./pagos-client');
const { createVentaPresencialMysql } = require('./venta-presencial-mysql');
const { createVentaPresencial } = require('./venta-presencial');
const { createVentaPresencialRouter } = require('./venta-presencial-http');

// El middleware se monta antes del router histórico, sin consumir su HMAC.
// Sin flag o configuración, las rutas candidatas fallan cerradas.
function createComposicionPresencial({ env = {}, pool, gatewayPort, fetchImpl } = {}) {
  let router = null;
  if (env.CATALOGO_VENTA_PRESENCIAL_CANDIDATA === 'true' && pool) {
    try {
      const inbound = createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' });
      const outbound = createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'catalogo' });
      const pagos = createPagosClient({ gatewayPort, serviceAuth: outbound, ...(fetchImpl ? { fetchImpl } : {}) });
      const venta = createVentaPresencial({ store: createVentaPresencialMysql(pool), pagos });
      router = createVentaPresencialRouter({ serviceAuth: inbound, venta });
    } catch (_) { /* Configuración incompleta: no abrir rutas. */ }
  }
  return (req, res, next) => {
    if (!/^\/ventas-presenciales(?:\/|$)/.test(req.path)) return next();
    if (!router) return res.status(503).json({ error: 'Servicio no disponible' });
    return router(req, res, next);
  };
}
module.exports = { createComposicionPresencial };
