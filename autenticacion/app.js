'use strict';

const express = require('express');
const { healthRoutes } = require('../routes/health');
const { notFound, serverError } = require('../middleware/errors');
const { createDatabase } = require('./repositories/database');
const { unavailableLogin } = require('./services/login');
const { diagnostic } = require('./diagnostic');
const { createAuthorization } = require('../catalogo/authorization');

const JSON_LIMIT = '8kb';

// El socket de Auth identifica al Gateway, no al navegador. Sin una frontera
// explícitamente confiable no se atribuye esa dirección a un cliente.
function unavailableClientIp() { return null; }

function send(res, result) {
  if (Array.isArray(result.cookies)) {
    for (const cookie of result.cookies) res.append('Set-Cookie', cookie);
  }
  res.set('Cache-Control', 'no-store');
  if (result.status === 204) return res.status(204).end();
  return res.status(result.status).json(result.body);
}

// `login` conserva la firma histórica para las pruebas y el modo cerrado.
// `runtime` es la composición RF-01 del MVP; si falta, todo responde 503.
function createApp(login = unavailableLogin, runtime = null, clientIp = unavailableClientIp, authorize = createAuthorization()) {
  if (typeof clientIp !== 'function') throw new Error('IP confiable no disponible');
  const app = express();
  const database = createDatabase();
  app.locals.database = database;
  app.locals.runtime = runtime;
  app.disable('x-powered-by');
  app.use(healthRoutes('autenticacion'));

  app.post('/api/auth/login', express.json({ limit: JSON_LIMIT }), async (req, res) => {
    if (runtime) {
      try {
        return send(res, await runtime.login({ body: req.body, ip: clientIp(req) }));
      } catch (error) {
        diagnostic('login_http', error);
        return res.status(503).json({ error: 'Servicio no disponible' });
      }
    }
    const result = await login(req.body);
    res.status(result.status).json(result.body);
  });

  const json = express.json({ limit: JSON_LIMIT });
  app.use('/api/admin/usuarios', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const adminRead = authorize(['administrador']);
  const adminWrite = authorize(['administrador'], true);
  app.post('/api/admin/usuarios', json, adminWrite, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { if (!runtime || !runtime.usuariosEscritura) return res.status(503).json({ error: 'Servicio no disponible' });
      return send(res, await runtime.usuariosEscritura.crear(req.catalogoActor, req.body));
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });
  app.patch('/api/admin/usuarios/:id', json, adminWrite, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { if (!runtime || !runtime.usuariosEscritura) return res.status(503).json({ error: 'Servicio no disponible' });
      return send(res, await runtime.usuariosEscritura.editar(req.catalogoActor, req.params.id, req.body));
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });
  app.get('/api/admin/usuarios', adminRead, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { if (!runtime || !runtime.usuariosAdmin) return res.status(503).json({ error: 'Servicio no disponible' });
      return send(res, await runtime.usuariosAdmin.listar(req.query));
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });
  app.get('/api/admin/usuarios/resumen', adminRead, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { if (!runtime || !runtime.usuariosAdmin) return res.status(503).json({ error: 'Servicio no disponible' });
      if (Object.keys(req.query).length) return res.status(400).json({ error: 'Datos inválidos' });
      return send(res, await runtime.usuariosAdmin.resumen());
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });
  app.get('/api/admin/usuarios/:id', adminRead, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { if (!runtime || !runtime.usuariosAdmin) return res.status(503).json({ error: 'Servicio no disponible' });
      return send(res, await runtime.usuariosAdmin.obtener(req.params.id));
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });
  const route = (path, method, work) => {
    app[method](path, json, async (req, res) => {
      if (!runtime) return res.status(503).json({ error: 'Servicio no disponible' });
      try {
        return send(res, await work(req));
      } catch (_) {
        return res.status(503).json({ error: 'Servicio no disponible' });
      }
    });
  };

  route('/api/auth/refresh', 'post', (req) => runtime.refresh({
    cookieHeader: req.get('cookie'), csrfHeader: req.get('x-csrf-token')
  }));
  route('/api/auth/logout', 'post', (req) => runtime.logout({
    cookieHeader: req.get('cookie'), csrfHeader: req.get('x-csrf-token')
  }));
  route('/api/auth/register', 'post', (req) => runtime.register({ body: req.body }));
  // Registro, verificación y recuperación aún no están validados para este MVP.
  const pending = () => ({ status: 503, body: { error: 'Servicio no disponible' } });
  route('/api/auth/email-verifications/confirm', 'post', pending);
  route('/api/auth/email-verifications/resend', 'post', pending);
  route('/api/auth/password-recovery/request', 'post', pending);
  route('/api/auth/password-recovery/confirm', 'post', pending);

  app.get('/api/auth/session', async (req, res) => {
    if (!runtime) return res.status(503).json({ error: 'Servicio no disponible' });
    try {
      return send(res, await runtime.session({ cookieHeader: req.get('cookie') }));
    } catch (_) {
      return res.status(503).json({ error: 'Servicio no disponible' });
    }
  });

  app.get('/ready', async (req, res) => {
    try {
      await database.ready();
      res.status(200).json({ status: 'ok' });
    } catch (_) {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use(notFound);
  app.use(serverError);
  return app;
}

module.exports = createApp();
module.exports.createApp = createApp;
module.exports.send = send;
