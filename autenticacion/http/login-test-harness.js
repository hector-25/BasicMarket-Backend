'use strict';

const express = require('express');
const { validate, INVALID, UNAVAILABLE } = require('../services/login');

// SOLO arnés para pruebas inyectadas en el proceso, jamás montado por server.js.
// NODE_ENV no activa rutas reales: se requiere llamada explícita a la fábrica.
// No recibe cabeceras proxy ni pretende autenticar tráfico entre procesos.
function createLoginTestHarness({ login, trustedContext } = {}) {
  if (process.env.NODE_ENV !== 'test' || typeof login !== 'function' ||
      typeof trustedContext !== 'function') throw new Error('Arnés no disponible');
  const app = express();
  app.disable('x-powered-by');
  app.post('/api/auth/login', express.json({ limit: '4kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (process.env.NODE_ENV !== 'test') return res.status(503).json(UNAVAILABLE);
    const input = validate(req.body);
    if (!input) return res.status(400).json(INVALID);
    try {
      const context = trustedContext(req);
      const result = await login(input, context);
      if (!result || ![200, 400, 401, 503].includes(result.status) || !result.body ||
          typeof result.body !== 'object' || Array.isArray(result.body)) throw new Error();
      return res.status(result.status).json(result.body);
    } catch (_) { return res.status(503).json(UNAVAILABLE); }
  });
  return app;
}

module.exports = { createLoginTestHarness };
