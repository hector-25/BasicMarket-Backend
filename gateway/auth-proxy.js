'use strict';

const { authOrigin } = require('./auth-client');
const { readOrigins } = require('../config/origins');

const UNAVAILABLE = { error: 'Servicio no disponible' };

// Proxy del Gateway hacia Autenticación. Reenvía cookies HttpOnly y Set-Cookie
// sin exponer tokens al cliente web. No valida roles: eso ocurre en Auth.
// Orígenes aceptados: WEB_ORIGIN y MOVIL_ORIGIN, comparados literalmente y sin
// comodines. Una llamada servidor a servidor (AdminWeb) sin Origin sigue
// permitida; sin orígenes configurados, toda petición con Origin se rechaza.
function createGatewayProxy({ env = process.env, fetchImpl = fetch } = {}) {
  const origin = authOrigin(env.AUTH_ORIGIN);
  const allowed = new Set(readOrigins(env));

  function originAllowed(req) {
    const requestOrigin = req.get('origin');
    if (!requestOrigin) return true; // llamada servidor-a-servidor (Next.js)
    return allowed.has(requestOrigin);
  }

  async function forward(req, res, path, method) {
    if (!originAllowed(req)) {
      return res.status(403).json({ error: 'Solicitud inválida' });
    }
    const headers = {};
    if (req.get('content-type')) headers['content-type'] = req.get('content-type');
    if (req.get('cookie')) headers.cookie = req.get('cookie');
    if (req.get('x-csrf-token')) headers['x-csrf-token'] = req.get('x-csrf-token');
    const init = { method, headers, redirect: 'error', signal: AbortSignal.timeout(5000), cache: 'no-store' };
    if (method !== 'GET') init.body = JSON.stringify(req.body === undefined ? {} : req.body);
    try {
      const response = await fetchImpl(`${origin}${path}`, init);
      if (path === '/api/auth/login' && response.status === 503 && env.NODE_ENV === 'development') {
        console.warn('[Gateway RF-01] Autenticación devolvió HTTP 503.');
      }
      const text = await response.text();
      res.status(response.status);
      const contentType = response.headers.get('content-type');
      if (contentType) res.set('content-type', contentType);
      const setCookies = typeof response.headers.getSetCookie === 'function'
        ? response.headers.getSetCookie() : [];
      for (const cookie of setCookies) res.append('Set-Cookie', cookie);
      res.set('Cache-Control', 'no-store');
      return res.send(text);
    } catch (_) {
      if (path === '/api/auth/login' && env.NODE_ENV === 'development') {
        console.warn('[Gateway RF-01] No se pudo contactar Autenticación.');
      }
      return res.status(503).json(UNAVAILABLE);
    }
  }

  return {
    login: (req, res) => forward(req, res, '/api/auth/login', 'POST'),
    refresh: (req, res) => forward(req, res, '/api/auth/refresh', 'POST'),
    logout: (req, res) => forward(req, res, '/api/auth/logout', 'POST'),
    session: (req, res) => forward(req, res, '/api/auth/session', 'GET'),
    register: (req, res) => forward(req, res, '/api/auth/register', 'POST'),
    confirmEmail: (req, res) => forward(req, res, '/api/auth/email-verifications/confirm', 'POST'),
    resendEmail: (req, res) => forward(req, res, '/api/auth/email-verifications/resend', 'POST'),
    verificationStatus: (req, res) => forward(req, res, '/api/auth/email-verifications/status', 'GET'),
    requestRecovery: (req, res) => forward(req, res, '/api/auth/password-recovery/request', 'POST'),
    confirmRecovery: (req, res) => forward(req, res, '/api/auth/password-recovery/confirm', 'POST')
  };
}

module.exports = { createGatewayProxy };
