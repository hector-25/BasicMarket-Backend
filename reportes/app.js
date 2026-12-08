'use strict';

const express = require('express');
const { createAuthorization } = require('../catalogo/authorization');
const { healthRoutes } = require('../routes/health');
const { notFound, serverError } = require('../middleware/errors');
const { periodo } = require('./periodo');
const { csv } = require('./csv');

function createApp({ authorize = createAuthorization(), reportes = null, auditoria = null } = {}) {
  const app = express(); app.disable('x-powered-by'); app.use(healthRoutes('reportes'));
  app.use('/api/reportes', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const admin = authorize(['administrador']);
  async function run(req, res, exportar) {
    const filtro = periodo(req.query);
    if (!filtro) return res.status(400).json({ error: 'Datos inválidos' });
    if (!reportes || typeof reportes.consultar !== 'function' || !auditoria || typeof auditoria.registrar !== 'function') return res.status(503).json({ error: 'Servicio no disponible' });
    try {
      const data = await reportes.consultar(filtro);
      if (!data || typeof data !== 'object' || Array.isArray(data) || !['resumen', 'ventas', 'inventario', 'pedidos', 'pagos', 'cajas'].every((k) => data[k] && typeof data[k] === 'object' && !Array.isArray(data[k]))) throw new Error('Datos incompletos');
      const result = { ...data, periodo: { desde: filtro.desde, hasta: filtro.hasta, zonaHoraria: filtro.zonaHoraria } };
      const body = exportar ? csv(result) : null;
      await auditoria.registrar({ actorId: req.catalogoActor.id, accion: exportar ? 'exportar' : 'consultar', desde: filtro.desde, hasta: filtro.hasta });
      if (exportar) return res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="reportes.csv"').send(body);
      return res.json(result);
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  }
  app.get('/api/reportes', admin, (req, res) => run(req, res, false));
  app.get('/api/reportes/exportar', admin, (req, res) => run(req, res, true));
  app.use(notFound); app.use(serverError); return app;
}
module.exports = { createApp };
