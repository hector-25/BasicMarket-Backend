'use strict';
const { readPort } = require('../config/port');
function createPagosPool(env, createPool) {
  if (!env || typeof createPool !== 'function' || env.NODE_ENV !== 'development' || (env.PAGOS_EFECTIVO_CANDIDATO !== 'true' && env.PAGOS_CONFIGURACION_BANCARIA_ENABLED !== 'true' && env.PAGOS_RESUMEN_ENABLED !== 'true' && env.PAGOS_PRESENCIAL_CANDIDATO !== 'true' && env.REPORTES_ENABLED !== 'true') || env.PAGOS_DB_HOST !== '127.0.0.1') return null;
  const user = env.PAGOS_DB_USER;
  if (typeof user !== 'string' || !/^[A-Za-z0-9_]{1,32}$/.test(user) || user.toLowerCase() === 'root' ||
      typeof env.PAGOS_DB_PASSWORD !== 'string' || !env.PAGOS_DB_PASSWORD.trim()) return null;
  const other = [env.DB_USER, env.CATALOGO_DB_USER, env.PEDIDOS_DB_USER, env.DB_REGISTRATION_USER, env.DB_PROVISION_USER].filter(Boolean);
  if (other.some((value) => typeof value !== 'string' || value.toLowerCase() === user.toLowerCase())) return null;
  return createPool({ host: '127.0.0.1', port: readPort(env, 'PAGOS_DB_PORT', 3307), user, password: env.PAGOS_DB_PASSWORD,
    database: 'basicmarket_pagos_mvp', supportBigNumbers: true, bigNumberStrings: true, connectionLimit: 10, timezone: 'Z' });
}
module.exports = { createPagosPool };
