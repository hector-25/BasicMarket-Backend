'use strict';

// Configuración de seguridad aprobada para RF-01.
// Este módulo no lee archivos .env, no abre conexiones y no genera hashes al importarse.
// La clave JWT y el hash dummy real se inyectan desde fuera (gestor de secretos).

const BCRYPT_COST = 12;
const ACCESS_TOKEN_TTL_SECONDS = 900;
const SESSION_MAX_MS = 8 * 60 * 60 * 1000;
const RENEWAL_SECRET_BYTES = 32;
// Decisión dentro de lo aprobado: la renovación nunca excede la expiración de la sesión.
const RENEWAL_TTL_MS = SESSION_MAX_MS;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS_PER_EMAIL = 5;
const LOGIN_MAX_ATTEMPTS_PER_IP = 30;
const CSRF_TOKEN_BYTES = 32;
const ACCESS_COOKIE_MAX_AGE_SECONDS = 900;

const BCRYPT_HASH = /^\$2[aby]\$(\d\d)\$[./A-Za-z0-9]{53}$/;

// Coste declarado por un hash bcrypt, sin comparar contraseñas.
function bcryptCostOf(hash) {
  if (typeof hash !== 'string') return null;
  const match = BCRYPT_HASH.exec(hash);
  return match ? Number(match[1]) : null;
}

module.exports = Object.freeze({
  BCRYPT_COST,
  ACCESS_TOKEN_TTL_SECONDS,
  SESSION_MAX_MS,
  RENEWAL_SECRET_BYTES,
  RENEWAL_TTL_MS,
  LOGIN_WINDOW_MS,
  LOGIN_MAX_ATTEMPTS_PER_EMAIL,
  LOGIN_MAX_ATTEMPTS_PER_IP,
  CSRF_TOKEN_BYTES,
  ACCESS_COOKIE_MAX_AGE_SECONDS,
  bcryptCostOf
});
