'use strict';

const { ACCESS_COOKIE_MAX_AGE_SECONDS, SESSION_MAX_MS } = require('../config/security');

const NAMES = Object.freeze({ access: 'bm_access', refresh: 'bm_refresh', csrf: 'bm_csrf' });
const REFRESH_PATH = '/api/auth';
const ACCESS_PATH = '/';
const REFRESH_MAX_AGE_SECONDS = Math.floor(SESSION_MAX_MS / 1000);
const NAME = /^bm_[a-z]+$/;
const VALUE = /^[A-Za-z0-9._~-]{1,4096}$/;

// Serialización de cookies de sesión. Secure solo con NODE_ENV=production.
// No se define Domain: la cookie queda ligada al host que la emite.
function createCookies({ env = {} } = {}) {
  if (env === null || typeof env !== 'object') throw new Error('Configuración no disponible');
  const secure = env.NODE_ENV === 'production' ? '; Secure' : '';

  function base(name, path, maxAge, httpOnly) {
    return `${name}=; Path=${path}; Max-Age=${maxAge}${httpOnly ? '; HttpOnly' : ''}; SameSite=Strict${secure}`;
  }

  function serialize(name, value, { path, maxAge, httpOnly }) {
    if (!NAME.test(name) || typeof value !== 'string' || !VALUE.test(value) ||
        typeof path !== 'string' || !path.startsWith('/') || path.includes(';') || path.includes(',') ||
        !Number.isInteger(maxAge) || maxAge < 1 || maxAge > REFRESH_MAX_AGE_SECONDS) {
      throw new Error('Cookie no disponible');
    }
    return `${name}=${value}; Path=${path}; Max-Age=${maxAge}${httpOnly ? '; HttpOnly' : ''}; SameSite=Strict${secure}`;
  }

  function refreshMaxAge(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Cookie no disponible');
    return Math.min(Math.trunc(seconds), REFRESH_MAX_AGE_SECONDS);
  }

  return {
    names: { ...NAMES },
    access(value) {
      return serialize(NAMES.access, value, {
        path: ACCESS_PATH, maxAge: ACCESS_COOKIE_MAX_AGE_SECONDS, httpOnly: true
      });
    },
    refresh(value, maxAgeSeconds) {
      return serialize(NAMES.refresh, value, {
        path: REFRESH_PATH, maxAge: refreshMaxAge(maxAgeSeconds), httpOnly: true
      });
    },
    // Cookie CSRF legible por JavaScript: no lleva HttpOnly (doble submit).
    csrf(value) {
      return serialize(NAMES.csrf, value, {
        path: ACCESS_PATH, maxAge: ACCESS_COOKIE_MAX_AGE_SECONDS, httpOnly: false
      });
    },
    clearAccess() { return base(NAMES.access, ACCESS_PATH, 0, true); },
    clearRefresh() { return base(NAMES.refresh, REFRESH_PATH, 0, true); },
    clearCsrf() { return base(NAMES.csrf, ACCESS_PATH, 0, false); }
  };
}

module.exports = { createCookies, NAMES, REFRESH_PATH, ACCESS_PATH, REFRESH_MAX_AGE_SECONDS };
