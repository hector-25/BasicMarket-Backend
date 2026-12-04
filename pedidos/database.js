'use strict';

const { readPort } = require('../config/port');

function createPedidosPool(env, createPool) {
  if (!env || typeof createPool !== 'function' || env.NODE_ENV !== 'development' ||
      env.PEDIDOS_ENABLED !== 'true' || env.PEDIDOS_DB_HOST !== '127.0.0.1') return null;
  const valid = (s) => typeof s === 'string' && s.length > 0 && s.length <= 32 && s === s.trim() && !/[\x00-\x1f\x7f]/.test(s);
  if (!valid(env.PEDIDOS_DB_USER) || !valid(env.DB_USER) || !valid(env.CATALOGO_DB_USER) ||
      typeof env.PEDIDOS_DB_PASSWORD !== 'string' || !env.PEDIDOS_DB_PASSWORD.trim()) return null;
  const other = [env.DB_USER, env.CATALOGO_DB_USER, env.DB_REGISTRATION_USER, env.DB_PROVISION_USER].filter(Boolean);
  if (env.PEDIDOS_DB_USER.toLowerCase() === 'root' || other.some((u) => typeof u !== 'string' || u.toLowerCase() === env.PEDIDOS_DB_USER.toLowerCase())) return null;
  return createPool({ host: '127.0.0.1', port: readPort(env, 'PEDIDOS_DB_PORT', 3307),
    user: env.PEDIDOS_DB_USER, password: env.PEDIDOS_DB_PASSWORD, database: 'basicmarket_pedidos_mvp',
    supportBigNumbers: true, bigNumberStrings: true, connectionLimit: 10, timezone: 'Z' });
}
module.exports = { createPedidosPool };
