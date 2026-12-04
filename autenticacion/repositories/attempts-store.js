'use strict';

const crypto = require('crypto');

const GENERIC = 'Control de intentos no disponible';

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

// Store MySQL para `createAttempts`. La clave (correo o IP) nunca se guarda en
// claro: solo SHA-256. No abre conexiones al construirse.
function createAttemptsStore({ getConnection } = {}) {
  if (typeof getConnection !== 'function') throw new Error(GENERIC);

  async function withConnection(work) {
    let connection;
    try {
      connection = await getConnection();
      const result = await work(connection);
      connection.release();
      connection = null;
      return result;
    } catch (_) {
      if (connection) { try { connection.destroy(); } catch (_) { /* sin detalle */ } }
      throw new Error(GENERIC);
    }
  }

  return {
    async check(key, { from, to } = {}) {
      if (typeof key !== 'string' || !key || !Number.isFinite(from) || !Number.isFinite(to)) throw new Error(GENERIC);
      const hash = sha256(key);
      return withConnection(async (connection) => {
        const [rows] = await connection.execute(
          `SELECT COUNT(*) AS total FROM intentos_login
           WHERE clave_hash = ? AND ocurrido_en > ? AND ocurrido_en <= ?`,
          [hash, new Date(from), new Date(to)]
        );
        const total = Number(rows && rows[0] && rows[0].total);
        if (!Number.isInteger(total) || total < 0) throw new Error(GENERIC);
        return total;
      });
    },

    async record(key, at) {
      if (typeof key !== 'string' || !key || !Number.isInteger(at)) throw new Error(GENERIC);
      const hash = sha256(key);
      await withConnection((connection) =>
        connection.execute('INSERT INTO intentos_login (clave_hash, ocurrido_en) VALUES (?, ?)', [hash, new Date(at)]));
    },

    async success(key) {
      if (typeof key !== 'string' || !key) throw new Error(GENERIC);
      const hash = sha256(key);
      await withConnection((connection) =>
        connection.execute('DELETE FROM intentos_login WHERE clave_hash = ?', [hash]));
    }
  };
}

module.exports = { createAttemptsStore };
