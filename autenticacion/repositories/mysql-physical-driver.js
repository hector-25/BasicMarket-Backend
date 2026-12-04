'use strict';

const mysql = require('mysql2/promise');
const { configuration } = require('./database');
const { createExclusivePhysicalProvider } = require('./exclusive-physical-provider');
const { createTransactionManager } = require('./transaction-manager');
const { diagnostic } = require('../diagnostic');

// Una conexión física nueva por transacción: nunca reutilizar un estado incierto.
// La construcción no abre conexiones ni lee archivos .env.
function createMysqlPhysicalDriver({ env, connect = mysql.createConnection, readFile } = {}) {
  if (typeof connect !== 'function') throw new Error('Proveedor no disponible');
  const options = configuration(env, readFile);
  delete options.connectionLimit;
  delete options.waitForConnections;
  Object.assign(options, { timezone: 'Z', supportBigNumbers: true, bigNumberStrings: true });

  return Object.freeze({
    async open() {
      try { return await connect(options); } catch (error) { diagnostic('mysql_conexion', error); throw new Error('Proveedor no disponible'); }
    },
    async configureUtcIsolation(connection) {
      try {
        await connection.execute("SET SESSION time_zone = '+00:00'", []);
        await connection.execute('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED', []);
        await connection.execute('SET SESSION autocommit = 1', []);
      } catch (error) { diagnostic('mysql_configuracion_sesion', error); throw new Error('Proveedor no disponible'); }
    },
    async verifyState(connection) {
      try {
        const [rows] = await connection.execute(
          'SELECT @@session.time_zone AS zona, @@session.transaction_isolation AS aislamiento, @@session.autocommit AS autocommit', []);
        const valid = Array.isArray(rows) && rows.length === 1 && rows[0].zona === '+00:00' &&
          rows[0].aislamiento === 'READ-COMMITTED' && Number(rows[0].autocommit) === 1;
        if (!valid) diagnostic('mysql_estado_sesion');
        return valid;
      } catch (error) { diagnostic('mysql_verificacion_sesion', error); return false; }
    }
  });
}

function createMysqlTransactionManager({ env, connect, readFile, timeoutMs = 5000 } = {}) {
  const driver = createMysqlPhysicalDriver({ env, connect, readFile });
  const provider = createExclusivePhysicalProvider({ driver, timeoutMs });
  return createTransactionManager({ provider, timeoutMs });
}

module.exports = { createMysqlPhysicalDriver, createMysqlTransactionManager };
