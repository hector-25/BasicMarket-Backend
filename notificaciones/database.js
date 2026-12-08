'use strict';

const { readPort } = require('../config/port');

// El pool apunta exclusivamente a la base de Notificaciones. Los flags de los
// demás módulos no lo habilitan: este servicio tiene su propio interruptor.
function createNotificacionesPool(env, createPool) {
  if (!env || typeof createPool !== 'function') return null;
  if (env.NODE_ENV !== 'development') return null;
  if (env.NOTIFICACIONES_ENABLED !== 'true') return null;
  if (env.NOTIFICACIONES_DB_HOST !== '127.0.0.1') return null;
  const user = env.NOTIFICACIONES_DB_USER;
  if (typeof user !== 'string' || !/^[A-Za-z0-9_]{1,32}$/.test(user) || user.toLowerCase() === 'root') return null;
  if (typeof env.NOTIFICACIONES_DB_PASSWORD !== 'string' || !env.NOTIFICACIONES_DB_PASSWORD.trim()) return null;
  const other = [env.DB_USER, env.CATALOGO_DB_USER, env.PEDIDOS_DB_USER, env.PAGOS_DB_USER,
    env.DB_REGISTRATION_USER, env.DB_PROVISION_USER].filter(Boolean);
  if (other.some((value) => typeof value !== 'string' || value.toLowerCase() === user.toLowerCase())) return null;
  return createPool({
    host: '127.0.0.1', port: readPort(env, 'NOTIFICACIONES_DB_PORT', 3307), user,
    password: env.NOTIFICACIONES_DB_PASSWORD, database: 'basicmarket_notificaciones_mvp',
    supportBigNumbers: true, bigNumberStrings: true, connectionLimit: 10, timezone: 'Z'
  });
}

module.exports = { createNotificacionesPool };
