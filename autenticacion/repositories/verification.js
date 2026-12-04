'use strict';

const crypto = require('crypto');

const GENERIC = 'Verificación no disponible';
const MAX_ATTEMPTS = 5;
const RESEND_WINDOW_MS = 15 * 60 * 1000;
const MAX_RESENDS = 3;

function sameHash(stored, provided) {
  if (!Buffer.isBuffer(stored) || stored.length !== 32 ||
      !Buffer.isBuffer(provided) || provided.length !== 32) return false;
  return crypto.timingSafeEqual(stored, provided);
}

function createVerificationRepository({ getConnection, now = () => new Date() } = {}) {
  if (typeof getConnection !== 'function' || typeof now !== 'function') throw new Error(GENERIC);

  async function withTransaction(work) {
    let connection;
    try {
      connection = await getConnection();
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      connection.release();
      connection = null;
      return result;
    } catch (_) {
      if (connection) {
        try { await connection.rollback(); } catch (_) { /* sin detalle */ }
        try { connection.destroy(); } catch (_) { /* sin detalle */ }
      }
      throw new Error(GENERIC);
    }
  }

  return {
    // Reenvío silencioso: nunca revela si el correo existe o ya está verificado.
    async resend({ correo, codigoHmac, claveVersion, expiraEn, correlationId } = {}) {
      if (typeof correo !== 'string' || !correo ||
          !Buffer.isBuffer(codigoHmac) || codigoHmac.length !== 32 ||
          !Number.isInteger(claveVersion) || claveVersion < 1 ||
          !(expiraEn instanceof Date) || Number.isNaN(expiraEn.getTime())) return { sent: false };

      return withTransaction(async (connection) => {
        const [users] = await connection.execute(
          'SELECT id, correo_verificado_en FROM usuarios WHERE correo_normalizado = ? FOR UPDATE', [correo]);
        if (!Array.isArray(users) || users.length !== 1) return { sent: false };
        const user = users[0];
        if (user.correo_verificado_en !== null && user.correo_verificado_en !== undefined) return { sent: false };

        const at = now();
        const since = new Date(at.getTime() - RESEND_WINDOW_MS);
        const [recent] = await connection.execute(
          'SELECT COUNT(*) AS total FROM envios_verificacion WHERE usuario_id = ? AND solicitado_en > ?',
          [user.id, since]);
        if (Number(recent[0].total) >= MAX_RESENDS) return { sent: false };

        await connection.execute(
          `UPDATE verificaciones_email SET invalidado_en = ?
           WHERE usuario_id = ? AND consumido_en IS NULL AND invalidado_en IS NULL`,
          [at, user.id]);

        const [verification] = await connection.execute(
          `INSERT INTO verificaciones_email
             (usuario_id, codigo_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en)
           VALUES (?, ?, ?, 0, ?, ?)`,
          [user.id, codigoHmac, claveVersion, at, expiraEn]);
        const verificacionId = String(verification.insertId);

        await connection.execute(
          'INSERT INTO envios_verificacion (usuario_id, verificacion_id, solicitado_en) VALUES (?, ?, ?)',
          [user.id, verificacionId, at]);
        await connection.execute(
          `INSERT INTO auditoria_autenticacion
             (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
           VALUES (NULL, ?, 'reenvio_verificacion', 'exito', NULL, ?, ?)`,
          [user.id, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);
        return { sent: true, usuarioId: String(user.id) };
      });
    },

    async consume({ correo, codigoHmac, correlationId } = {}) {
      if (typeof correo !== 'string' || !correo ||
          !Buffer.isBuffer(codigoHmac) || codigoHmac.length !== 32) return { ok: false };

      return withTransaction(async (connection) => {
        const [rows] = await connection.execute(
          `SELECT v.id, v.usuario_id, v.codigo_hmac, v.intentos_fallidos, v.expira_en
           FROM verificaciones_email v JOIN usuarios u ON u.id = v.usuario_id
           WHERE u.correo_normalizado = ? AND v.consumido_en IS NULL AND v.invalidado_en IS NULL
           ORDER BY v.id DESC LIMIT 1 FOR UPDATE`, [correo]);
        if (!Array.isArray(rows) || rows.length !== 1) return { ok: false };
        const row = rows[0];
        const at = now();
        if (Number(row.intentos_fallidos) >= MAX_ATTEMPTS) return { ok: false };
        if (!(row.expira_en instanceof Date) || row.expira_en.getTime() <= at.getTime()) return { ok: false };

        if (!sameHash(row.codigo_hmac, codigoHmac)) {
          await connection.execute(
            'UPDATE verificaciones_email SET intentos_fallidos = intentos_fallidos + 1 WHERE id = ?', [row.id]);
          return { ok: false };
        }

        const [consumed] = await connection.execute(
          'UPDATE verificaciones_email SET consumido_en = ? WHERE id = ? AND consumido_en IS NULL', [at, row.id]);
        if (Number(consumed.affectedRows) !== 1) return { ok: false };
        await connection.execute(
          'UPDATE usuarios SET correo_verificado_en = ?, actualizado_en = ? WHERE id = ?',
          [at, at, row.usuario_id]);
        await connection.execute(
          `INSERT INTO auditoria_autenticacion
             (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
           VALUES (NULL, ?, 'verificacion_email', 'exito', NULL, ?, ?)`,
          [row.usuario_id, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);
        return { ok: true, usuarioId: String(row.usuario_id) };
      });
    }
  };
}

module.exports = { createVerificationRepository };
