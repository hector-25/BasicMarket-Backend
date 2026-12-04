'use strict';

const express = require('express');
const { validate, INVALID, UNAVAILABLE } = require('../autenticacion/services/login');

// SOLO pruebas: el transporte inyectado no acredita autenticación entre servicios.
function createGatewayLoginTestHarness({ transport } = {}) {
  if (process.env.NODE_ENV !== 'test' || typeof transport !== 'function') throw new Error('Arnés no disponible');
  const app = express();
  app.disable('x-powered-by');
  app.post('/api/auth/login', express.json({ limit: '4kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (process.env.NODE_ENV !== 'test') return res.status(503).json(UNAVAILABLE);
    const input = validate(req.body);
    if (!input) return res.status(400).json(INVALID);
    try {
      const result = await transport(input);
      if (!result || ![200, 400, 401, 503].includes(result.status) || !result.body ||
          typeof result.body !== 'object' || Array.isArray(result.body)) throw new Error();
      return res.status(result.status).json(result.body);
    } catch (_) { return res.status(503).json(UNAVAILABLE); }
  });
  return app;
}

module.exports = { createGatewayLoginTestHarness };
