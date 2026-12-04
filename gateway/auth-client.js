'use strict';

const { INVALID, UNAVAILABLE } = require('../autenticacion/services/login');

function authOrigin(value) {
  const origin = value === undefined ? 'http://127.0.0.1:4001' : value;
  if (typeof origin !== 'string' || !/^http:\/\/(127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$/.test(origin)) throw new Error('Origen inválido');
  const url = new URL(origin);
  if (url.port && (Number(url.port) < 1 || Number(url.port) > 65535)) throw new Error('Puerto inválido');
  return url.origin;
}

async function login(body) {
  try {
    const origin = authOrigin(process.env.AUTH_ORIGIN);
    const response = await fetch(`${origin}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(3000), redirect: 'error'
    });
    if (response.status === 400) return { status: 400, body: INVALID };
    if (response.status === 401) return { status: 401, body: { error: 'Credenciales inválidas' } };
    // Incluso un 200 ascendente queda bloqueado hasta habilitar sesiones reales.
    return { status: 503, body: UNAVAILABLE };
  } catch (_) {
    return { status: 503, body: UNAVAILABLE };
  }
}

module.exports = { login, authOrigin };
