'use strict';

const express = require('express');
const { healthRoutes } = require('../routes/health');
const { notFound, serverError } = require('../middleware/errors');
const { revisar } = require('./transferencia-reglas');

function createApp({ efectivo = null, transferencia = null, configuracionBancaria = null, resumen = null, authorize = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(healthRoutes('pagos'));
  app.use('/api/pagos', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  if (resumen && typeof authorize === 'function') {
    app.get('/api/pagos/resumen', authorize(['administrador']), async (req, res) => {
      try {
        const pagosConfirmados = await resumen.contarConfirmados();
        if (!Number.isSafeInteger(pagosConfirmados) || pagosConfirmados < 0) throw new Error('Resumen inválido');
        return res.json({ pagosConfirmados });
      } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    });
  }
  if (configuracionBancaria && typeof authorize === 'function') {
    const json = express.json({ limit: '8kb', strict: true });
    app.get('/api/pagos/configuracion-bancaria', authorize(['cliente', 'administrador']), async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try { return res.json({ configuracion: await configuracionBancaria.obtener() }); }
      catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    });
    app.put('/api/pagos/configuracion-bancaria', authorize(['administrador'], true), json, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try { return res.json({ configuracion: await configuracionBancaria.guardar(req.catalogoActor, req.body) }); }
      catch (error) {
        if (error.code === 'INVALIDO') return res.status(400).json({ error: 'Datos inválidos' });
        if (error.code === 'DENEGADO') return res.status(403).json({ error: 'Acceso denegado' });
        return res.status(503).json({ error: 'Resultado por confirmar', incierto: true });
      }
    });
  }
  if (transferencia && typeof authorize === 'function') {
    const json = express.json({ limit: '8kb', strict: true });
    app.post('/api/pagos/transferencia', authorize(['cliente'], true), json, async (req, res) => {
      try { return res.json({ pago: await transferencia.crear(req.catalogoActor, req.body) }); }
      catch (error) {
        if (error.code === 'INVALIDO') return res.status(400).json({ error: 'Datos inválidos' });
        if (error.code === 'DENEGADO') return res.status(403).json({ error: 'Acceso denegado' });
        if (error.code === 'CONFLICTO' || error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Conflicto' });
        return res.status(503).json({ error: 'Resultado por confirmar', incierto: true });
      }
    });
    // Sin implementación durable estas rutas conservan el 503 del cierre general.
    if (typeof transferencia.pendientes === 'function') {
      app.get('/api/pagos/transferencias/pendientes', authorize(['administrador']), async (req, res) => {
        try { return res.json({ pagos: await transferencia.pendientes(req.catalogoActor) }); }
        catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
      });
    }
    if (typeof transferencia.revisar === 'function') {
      app.post('/api/pagos/transferencia/:pagoId/revision', authorize(['administrador'], true), json, async (req, res) => {
        try {
          revisar(req.catalogoActor, req.params.pagoId, req.body);
          return res.json({ pago: await transferencia.revisar(req.catalogoActor, req.params.pagoId, req.body) });
        } catch (error) {
          if (error.code === 'INVALIDO') return res.status(400).json({ error: 'Datos inválidos' });
          if (error.code === 'DENEGADO') return res.status(403).json({ error: 'Acceso denegado' });
          if (error.code === 'CONFLICTO') return res.status(409).json({ error: 'Conflicto' });
          return res.status(503).json({ error: 'Resultado por confirmar', incierto: true });
        }
      });
    }
  }
  if (efectivo && typeof authorize === 'function') {
    const json = express.json({ limit: '8kb', strict: true });
    const run = (fn) => async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try { return await fn(req, res, req.catalogoActor); } catch (error) {
        if (error.code === 'INVALIDO') return res.status(400).json({ error: 'Datos inválidos' });
        if (error.code === 'DENEGADO') return res.status(403).json({ error: 'Acceso denegado' });
        if (error.code === 'CONFLICTO' || error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Conflicto' });
        return res.status(503).json({ error: 'Resultado por confirmar', incierto: true });
      }
    };
    app.post('/api/pagos/efectivo', json, authorize(['administrador'], true), run(async (req, res, actor) => {
      const pago = await efectivo.cobrar(actor, req.body);
      return res.json({ pago });
    }));
    app.get('/api/pagos/pedido/:pedidoId', authorize(['cliente', 'administrador']), run(async (req, res, actor) => {
      const pago = await efectivo.consultar(actor, req.params.pedidoId);
      if (!pago) return res.status(404).json({ codigo: 'PAGO_NO_EXISTE' });
      return res.json({ pago });
    }));
  }
  // No procesar ni registrar el cuerpo: aún no hay operaciones autorizadas.
  app.use('/api/pagos', (req, res) => res.set('Cache-Control', 'no-store')
    .status(503).json({ error: 'Servicio no disponible' }));
  app.use(notFound);
  app.use(serverError);
  return app;
}

module.exports = { createApp };
