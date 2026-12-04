'use strict';

const crypto = require('crypto');
const { CSRF_TOKEN_BYTES } = require('../config/security');

// 32 bytes en base64url = 43 caracteres.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

// Doble submit: el token se guarda en una cookie legible y se exige de nuevo en la cabecera
// x-csrf-token. SameSite=Strict es defensa adicional, no sustituto de esta comprobación.
function createCsrf({ randomBytes = crypto.randomBytes } = {}) {
  if (typeof randomBytes !== 'function') throw new Error('CSRF no disponible');
  return {
    generate() {
      const value = randomBytes(CSRF_TOKEN_BYTES);
      if (!Buffer.isBuffer(value) || value.length !== CSRF_TOKEN_BYTES) throw new Error('CSRF no disponible');
      return value.toString('base64url');
    },
    verify(headerValue, cookieValue) {
      if (typeof headerValue !== 'string' || typeof cookieValue !== 'string') return false;
      if (!TOKEN.test(headerValue) || !TOKEN.test(cookieValue)) return false;
      const header = Buffer.from(headerValue, 'utf8');
      const cookie = Buffer.from(cookieValue, 'utf8');
      if (header.length !== cookie.length) return false;
      return crypto.timingSafeEqual(header, cookie);
    }
  };
}

module.exports = { createCsrf, TOKEN };
