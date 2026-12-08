'use strict';
const { readPort } = require('../config/port');
function createReportesPool(env, createPool) {
  if (!env || typeof createPool !== 'function' || env.NODE_ENV !== 'development' || env.REPORTES_ENABLED !== 'true' || env.REPORTES_DB_HOST !== '127.0.0.1') return null;
  const user = env.REPORTES_DB_USER;
  if (typeof user !== 'string' || !/^[A-Za-z0-9_]{1,32}$/.test(user) || user.toLowerCase() === 'root' || typeof env.REPORTES_DB_PASSWORD !== 'string' || !env.REPORTES_DB_PASSWORD.trim()) return null;
  if ([env.DB_USER, env.CATALOGO_DB_USER, env.PEDIDOS_DB_USER, env.PAGOS_DB_USER, env.NOTIFICACIONES_DB_USER, env.DB_REGISTRATION_USER, env.DB_PROVISION_USER].filter(Boolean).some((v) => typeof v !== 'string' || v.toLowerCase() === user.toLowerCase())) return null;
  return createPool({ host: '127.0.0.1', port: readPort(env, 'REPORTES_DB_PORT', 3307), user,
    password: env.REPORTES_DB_PASSWORD, database: 'basicmarket_reportes_mvp', supportBigNumbers: true, bigNumberStrings: true, connectionLimit: 5, timezone: 'Z' });
}
module.exports = { createReportesPool };
