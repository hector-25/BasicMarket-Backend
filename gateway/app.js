'use strict';

const express = require('express');
const { healthRoutes } = require('../routes/health');
const { notFound, serverError } = require('../middleware/errors');
const authClient = require('./auth-client');
const { validate, INVALID, UNAVAILABLE } = require('../autenticacion/services/login');
const { createIpLimit } = require('./ip-limit');

const JSON_LIMIT = '8kb';

// `login` conserva la firma histórica (transporte inyectable) y el modo cerrado.
// `proxy` habilita el flujo funcional del MVP; sin él, solo existe el login y
// las rutas restantes responden 503.
function createApp(login = authClient.login, proxy = null, catalogProxy = null, pedidosProxy = null, internoProxy = null, pagosProxy = null, pagosInternoProxy = null, adminProxy = null, dashboardProxy = null, rf09InternoProxy = null, authInternoProxy = null, notificacionesProxy = null, notificacionesInternoProxy = null, reportesProxy = null, reportesInternoProxy = null) {
  const app = express();
  app.disable('x-powered-by');
  app.use(healthRoutes('gateway'));

  // Cubrir también las rutas internas que podrían reenviarse por los proxies
  // genéricos de los servicios, sin confiar en cabeceras del cliente.
  app.use(/^\/api\/(?:interno|catalogo\/interno|pedidos\/interno|pagos\/interno)(?=\/|$)/i, (req, res, next) => {
    const loopback = (address) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
    if (!req.socket || !loopback(req.socket.remoteAddress) || !loopback(req.socket.localAddress)) {
      return res.status(403).json({ error: 'No autorizado' });
    }
    return next();
  });

  app.post('/api/auth/login', express.json({ limit: JSON_LIMIT }), async (req, res) => {
    if (proxy) return proxy.login(req, res);
    const input = validate(req.body);
    if (!input) return res.status(400).json(INVALID);
    try {
      const result = await login(input);
      return res.status(result.status).json(result.body);
    } catch (_) {
      return res.status(503).json(UNAVAILABLE);
    }
  });

  const json = express.json({ limit: JSON_LIMIT });
  app.get('/api/admin/dashboard', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (typeof dashboardProxy !== 'function') return res.status(503).json({ error: 'Servicio no disponible' });
    return Promise.resolve().then(() => dashboardProxy(req, res, next)).catch(() => {
      if (!res.headersSent) return res.status(503).json({ error: 'Servicio no disponible' });
      return next();
    });
  });
  app.use('/api/admin', json, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!adminProxy) return res.status(503).json({ error: 'Servicio no disponible' });
    return adminProxy(req, res);
  });
  const route = (path, method, work) => {
    app[method](path, json, async (req, res) => {
      if (!proxy) return res.status(503).json(UNAVAILABLE);
      try {
        return await work(req, res);
      } catch (_) {
        return res.status(503).json(UNAVAILABLE);
      }
    });
  };

  // Límite por IP de la solicitud de recuperación: 20 por hora. Es una barrera
  // adicional en memoria; el límite por cuenta (5 por hora) es persistente y se
  // aplica en Autenticación.
  const recoveryIpLimit = createIpLimit({ windowMs: 60 * 60 * 1000, max: 20 });

  route('/api/auth/refresh', 'post', (req, res) => proxy.refresh(req, res));
  route('/api/auth/logout', 'post', (req, res) => proxy.logout(req, res));
  route('/api/auth/register', 'post', (req, res) => proxy.register(req, res));
  route('/api/auth/email-verifications/confirm', 'post', (req, res) => proxy.confirmEmail(req, res));
  route('/api/auth/email-verifications/resend', 'post', (req, res) => proxy.resendEmail(req, res));
  route('/api/auth/email-verifications/status', 'get', (req, res) => proxy.verificationStatus(req, res));
  route('/api/auth/password-recovery/request', 'post', (req, res) => {
    if (!recoveryIpLimit.allow(req.ip)) return res.status(429).json({ error: 'Demasiadas solicitudes' });
    return proxy.requestRecovery(req, res);
  });
  route('/api/auth/password-recovery/confirm', 'post', (req, res) => proxy.confirmRecovery(req, res));

  app.get('/api/auth/session', async (req, res) => {
    if (!proxy) return res.status(503).json(UNAVAILABLE);
    try {
      return await proxy.session(req, res);
    } catch (_) {
      return res.status(503).json(UNAVAILABLE);
    }
  });

  app.use('/api/catalogo', json, (req, res) => {
    if (!catalogProxy) return res.status(503).json({ error: 'Servicio no disponible' });
    return catalogProxy(req, res);
  });

  app.use('/api/interno', json, (req, res) => {
    if (req.path.startsWith('/reportes/')) {
      if (!reportesInternoProxy) return res.status(503).json({ error: 'Servicio no disponible' });
      return reportesInternoProxy(req, res);
    }
    if (req.path.startsWith('/pedidos/ventas-presenciales/') || req.path.startsWith('/pagos/ventas-presenciales') || req.path.startsWith('/catalogo/ventas-presenciales/')) {
      if (!rf09InternoProxy) return res.status(503).json({ error: 'Servicio no disponible' });
      return rf09InternoProxy(req, res);
    }
    if (req.path.startsWith('/pedidos/cobro/')) {
      if (!pagosInternoProxy) return res.status(503).json({ error: 'Servicio no disponible' });
      return pagosInternoProxy(req, res);
    }
    if (req.path.startsWith('/auth/repartidores/')) {
      if (!authInternoProxy) return res.status(503).json({ error: 'Servicio no disponible' });
      return authInternoProxy(req, res);
    }
    if (req.path.startsWith('/notificaciones/')) {
      if (!notificacionesInternoProxy) return res.status(503).json({ error: 'Servicio no disponible' });
      return notificacionesInternoProxy(req, res);
    }
    if (!internoProxy) return res.status(503).json({ error: 'Servicio no disponible' });
    return internoProxy(req, res);
  });

  app.use('/api/pedidos', json, (req, res) => {
    if (!pedidosProxy) return res.status(503).json({ error: 'Servicio no disponible' });
    return pedidosProxy(req, res);
  });

  app.use('/api/notificaciones', json, (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!notificacionesProxy) return res.status(503).json({ error: 'Servicio no disponible' });
    return notificacionesProxy(req, res);
  });

  app.use('/api/reportes', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!reportesProxy) return res.status(503).json({ error: 'Servicio no disponible' });
    return reportesProxy(req, res);
  });

  // No existe todavía un contrato de operaciones ni una política de roles por
  // ruta para pagos. Nunca reenviar rutas arbitrarias al servicio.
  app.use('/api/pagos', (req, res, next) => {
    if (!pagosProxy) return res.set('Cache-Control', 'no-store').status(503).json({ error: 'Servicio no disponible' });
    return json(req, res, () => pagosProxy(req, res, next));
  });

  app.use(notFound);
  app.use(serverError);
  return app;
}

module.exports = createApp();
module.exports.createApp = createApp;
