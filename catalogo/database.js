'use strict';

const { readPort } = require('../config/port');

function validUser(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 32 &&
    value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
}

// La comparación evita reutilizar nombres configurados; los permisos reales y
// el usuario efectivo MySQL deben verificarse por separado en el despliegue.
function createCatalogPool(env, createPool, diagnostic = () => {}) {
  const reject = (code) => { diagnostic('CONFIG', code); return null; };
  if (!env || typeof createPool !== 'function') return reject('NO_INICIALIZADO');
  if (env.NODE_ENV !== 'development') return reject('ENTORNO');
  if (env.CATALOGO_ENABLED !== 'true') return reject('FLAG');
  if (env.CATALOGO_DB_HOST !== '127.0.0.1') return reject('HOST');
  if (!validUser(env.CATALOGO_DB_USER)) return reject('USUARIO_CATALOGO_INVALIDO');
  if (typeof env.DB_USER !== 'string' || !env.DB_USER.trim()) return reject('DB_USER_AUSENTE');
  if (!validUser(env.DB_USER)) return reject('DB_USER_INVALIDO');
  if (typeof env.CATALOGO_DB_PASSWORD !== 'string' || !env.CATALOGO_DB_PASSWORD.trim()) return reject('PASSWORD_AUSENTE');
  const optionalUsers = [env.DB_REGISTRATION_USER, env.DB_PROVISION_USER];
  if (optionalUsers.some((value) => value === '')) diagnostic('CONFIG', 'AUTH_OPCIONAL_VACIO');
  if (optionalUsers.some((value) => value !== undefined && value !== '' && !validUser(value))) return reject('AUTH_OPCIONAL_INVALIDO');
  const relatedUsers = [env.DB_USER, ...optionalUsers.filter((value) => value !== undefined && value !== '')];
  const user = env.CATALOGO_DB_USER.toLowerCase();
  if (user === 'root') return reject('USUARIO_ROOT');
  if (relatedUsers.some((other) => other.toLowerCase() === user)) return reject('USUARIO_REUTILIZADO');
  return createPool({ host: '127.0.0.1', port: readPort(env, 'CATALOGO_DB_PORT', 3307),
    user: env.CATALOGO_DB_USER, password: env.CATALOGO_DB_PASSWORD, database: 'basicmarket_catalogo_mvp',
    supportBigNumbers: true, bigNumberStrings: true, connectionLimit: 10, timezone: 'Z' });
}

module.exports = { createCatalogPool };
