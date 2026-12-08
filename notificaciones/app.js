'use strict';

const express = require('express');
const { createAuthorization } = require('../catalogo/authorization');
const { healthRoutes } = require('../routes/health');
const { notFound, serverError } = require('../middleware/errors');
const { normalize, exact } = require('./eventos');

// Servicio cerrado: sin notificador compuesto responde 503 antes de aceptar
// cuerpos. La autenticación de servicio solo protege la puerta interna; la
// consulta del cliente valida la cookie y el rol en cada solicitud.
function createApp({ notificador = null, serviceAuth = null, mailerAuth = null, authServiceAuth = null,
  authorize = createAuthorization(), store = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(healthRoutes('notificaciones'));
  app.use(express.json({ limit: '8kb', strict: true }));
  app.use('/api/notificaciones', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const ready = (res) => (notificador && serviceAuth && typeof serviceAuth.middleware === 'function' ? true : (res.status(503).json({ error: 'Servicio no disponible' }), false));

  if (serviceAuth && typeof serviceAuth.middleware === 'function') {
    app.post('/api/notificaciones/interno/eventos', serviceAuth.middleware, async (req, res) => {
      if (!ready(res)) return undefined;
      if (!exact(req.body, ['evento', 'pedidoId', 'clienteId'])) return res.status(400).json({ error: 'Datos inválidos' });
      try {
        const resultado = await notificador.notificar(req.body);
        const nuevas = resultado.notificaciones.some((item) => !item.repetido);
        return res.status(nuevas ? 201 : 200).json({ resultado });
      } catch (error) {
        if (error && error.code === 'INVALIDO') return res.status(400).json({ error: 'Datos inválidos' });
        return res.status(503).json({ error: 'Servicio no disponible' });
      }
    });
  } else {
    app.post('/api/notificaciones/interno/eventos', (req, res) => res.status(503).json({ error: 'Servicio no disponible' }));
  }

  // Puerta interna exclusiva de Autenticación: solo correos de verificación o
  // recuperación con plantilla cerrada. No toca la tabla de notificaciones de
  // pedidos ni persiste códigos.
  const correoListo = mailerAuth && authServiceAuth && typeof authServiceAuth.middleware === 'function';
  if (correoListo) {
    app.post('/api/notificaciones/interno/correo-auth', authServiceAuth.middleware, async (req, res) => {
      if (!exact(req.body, ['codigo', 'correo', 'tipo'])) return res.status(400).json({ error: 'Datos inválidos' });
      try {
        await mailerAuth.enviar(req.body);
        return res.status(202).json({ enviado: true });
      } catch (_) {
        // Sin detalles del transporte ni del código.
        return res.status(502).json({ error: 'Envío no disponible' });
      }
    });
  } else {
    app.post('/api/notificaciones/interno/correo-auth', (req, res) => res.status(503).json({ error: 'Servicio no disponible' }));
  }

  const clienteRead = authorize(['cliente']);
  app.get('/api/notificaciones', clienteRead, async (req, res) => {
    if (!store || typeof store.listar !== 'function') return res.status(503).json({ error: 'Servicio no disponible' });
    if (Object.keys(req.query).length) return res.status(400).json({ error: 'Datos inválidos' });
    try {
      const items = await store.listar(req.catalogoActor.id, 50);
      return res.json({ items });
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });

  app.use('/api/notificaciones', (req, res) => res.status(503).json({ error: 'Servicio no disponible' }));
  app.use(notFound);
  app.use(serverError);
  return app;
}

module.exports = { createApp };
