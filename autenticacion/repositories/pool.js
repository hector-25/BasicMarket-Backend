'use strict';

const mysql = require('mysql2/promise');
const { configuration } = require('./database');

// Crea un pool a partir de variables de entorno ya validadas por `configuration`.
// No lee archivos .env: el proceso se inicia con `--env-file-if-exists`.
function createPoolFromEnv(env, overrides = {}) {
  const merged = { ...env, ...overrides };
  const options = configuration(merged);
  // Todo DATETIME se interpreta y escribe en UTC; las decisiones de vigencia
  // usan el reloj de Node en UTC. Los microsegundos de MySQL no se conservan
  // en JavaScript: se documenta como limitación del MVP.
  options.timezone = 'Z';
  options.connectTimeout = 5000;
  return mysql.createPool(options);
}

function connectionGetter(pool) {
  return () => pool.getConnection();
}

module.exports = { createPoolFromEnv, connectionGetter };
