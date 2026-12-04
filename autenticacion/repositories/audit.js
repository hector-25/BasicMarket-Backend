'use strict';

const crypto = require('crypto');

const GENERIC = 'Auditoría no disponible';
const HEX16 = /^[0-9a-f]{32}$/;
const ACTION = /^[a-z_]{3,64}$/;
const RESULT = /^[a-z_]{3,32}$/;

function binaryId(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !HEX16.test(value)) throw new Error(GENERIC);
  return Buffer.from(value, 'hex');
}

// Registro de auditoría en la misma conexión/transacción que la operación.
// El llamador decide si el fallo de auditoría debe abortar la operación.
function createAuditRepository({ getConnection, now = () => new Date(), randomBytes = crypto.randomBytes } = {}) {
  if (typeof getConnection !== 'function' || typeof now !== 'function' || typeof randomBytes !== 'function') {
    throw new Error(GENERIC);
  }

  function correlation() {
    const value = randomBytes(16);
    if (!Buffer.isBuffer(value) || value.length !== 16) throw new Error(GENERIC);
    return value.toString('hex');
  }

  return {
    newCorrelationId: correlation,
    async record({ actorId = null, subjectId = null, action, result, reason = null, correlationId = null } = {}, connection = null) {
      if (typeof action !== 'string' || !ACTION.test(action) ||
          typeof result !== 'string' || !RESULT.test(result)) throw new Error(GENERIC);
      const motivo = reason === null ? null : String(reason).slice(0, 255);
      const at = now();
      if (!(at instanceof Date) || Number.isNaN(at.getTime())) throw new Error(GENERIC);
      const sql = `INSERT INTO auditoria_autenticacion
        (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
        VALUES (?, ?, ?, ?, ?, ?, ?)`;
      const values = [actorId, subjectId, action, result, motivo, binaryId(correlationId), at];
      if (connection) {
        await connection.execute(sql, values);
        return;
      }
      let own;
      try {
        own = await getConnection();
        await own.execute(sql, values);
        own.release();
        own = null;
      } catch (_) {
        if (own) { try { own.destroy(); } catch (_) { /* sin detalle */ } }
        throw new Error(GENERIC);
      }
    }
  };
}

module.exports = { createAuditRepository };
