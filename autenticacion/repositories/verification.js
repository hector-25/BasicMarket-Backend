'use strict';

const crypto = require('crypto');

const GENERIC = 'Verificación no disponible';
const MAX_ATTEMPTS = 5;
// Un envío cada 60 s y como máximo cinco por hora, contando el inicial.
const RESEND_COOLDOWN_MS = 60 * 1000;
const SEND_WINDOW_MS = 60 * 60 * 1000;
const MAX_SENDS = 5;
const USER_ID = /^[1-9][0-9]{0,19}$/;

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
    // Estado de la cuenta para la verificación voluntaria. La ruta ya validó la
    // sesión: el usuario solo consulta su propia cuenta.
    async cuenta({ usuarioId } = {}) {
      if (typeof usuarioId !== 'string' || !USER_ID.test(usuarioId)) return { ok: false };
      let connection;
      try {
        connection = await getConnection();
        const [rows] = await connection.execute(
          'SELECT correo_normalizado, correo_verificado_en, habilitado FROM usuarios WHERE id = ?',
          [usuarioId]);
        if (!Array.isArray(rows) || rows.length !== 1) return { ok: false };
        const row = rows[0];
        return {
          ok: true,
          correo: row.correo_normalizado,
          verificado: row.correo_verificado_en !== null && row.correo_verificado_en !== undefined,
          habilitado: Number(row.habilitado) === 1
        };
      } catch (_) {
        return { ok: false };
      } finally {
        if (connection) { try { connection.release(); } catch (_) { /* sin detalle */ } }
      }
    },

    // Solicitud silenciosa y vinculada al usuario autenticado.
    async request({ usuarioId, correo, codigoHmac, claveVersion, expiraEn, correlationId } = {}) {
      if (typeof usuarioId !== 'string' || !USER_ID.test(usuarioId) ||
          typeof correo !== 'string' || !correo ||
          !Buffer.isBuffer(codigoHmac) || codigoHmac.length !== 32 ||
          !Number.isInteger(claveVersion) || claveVersion < 1 ||
          !(expiraEn instanceof Date) || Number.isNaN(expiraEn.getTime())) return { sent: false };

      return withTransaction(async (connection) => {
        const [users] = await connection.execute(
          'SELECT id, correo_normalizado, correo_verificado_en, habilitado FROM usuarios WHERE id = ? FOR UPDATE',
          [usuarioId]);
        if (!Array.isArray(users) || users.length !== 1) return { sent: false };
        const user = users[0];
        if (Number(user.habilitado) !== 1) return { sent: false };
        if (user.correo_verificado_en !== null && user.correo_verificado_en !== undefined) return { sent: false };
        if (user.correo_normalizado !== correo) return { sent: false };

        const at = now();
        const since = new Date(at.getTime() - SEND_WINDOW_MS);
        // El bloqueo de la fila del usuario serializa las solicitudes
        // simultáneas: dos peticiones concurrentes no pueden superar el límite.
        const [recent] = await connection.execute(
          'SELECT COUNT(*) AS total, MAX(solicitado_en) AS ultimo FROM envios_verificacion WHERE usuario_id = ? AND solicitado_en > ?',
          [user.id, since]);
        if (Number(recent[0].total) >= MAX_SENDS) return { sent: false };
        const ultimo = recent[0].ultimo;
        if (ultimo instanceof Date && at.getTime() - ultimo.getTime() < RESEND_COOLDOWN_MS) return { sent: false };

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
           VALUES (?, ?, 'envio_verificacion', 'exito', NULL, ?, ?)`,
          [user.id, user.id, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);
        return { sent: true, usuarioId: String(user.id), verificacionId };
      });
    },

    async consume({ usuarioId, correo, codigoHmac, correlationId } = {}) {
      if (typeof usuarioId !== 'string' || !USER_ID.test(usuarioId) ||
          typeof correo !== 'string' || !correo ||
          !Buffer.isBuffer(codigoHmac) || codigoHmac.length !== 32) return { ok: false };

      return withTransaction(async (connection) => {
        const [rows] = await connection.execute(
          `SELECT v.id, v.usuario_id, v.codigo_hmac, v.intentos_fallidos, v.expira_en
           FROM verificaciones_email v JOIN usuarios u ON u.id = v.usuario_id
           WHERE v.usuario_id = ? AND u.correo_normalizado = ? AND u.habilitado = 1
             AND v.consumido_en IS NULL AND v.invalidado_en IS NULL
           ORDER BY v.id DESC LIMIT 1 FOR UPDATE`, [usuarioId, correo]);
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
           VALUES (?, ?, 'verificacion_email', 'exito', NULL, ?, ?)`,
          [row.usuario_id, row.usuario_id, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);
        return { ok: true, usuarioId: String(row.usuario_id) };
      });
    },

    // Si el envío falla, el código no debe quedar utilizable. El envío sigue
    // contado para no ampliar el límite de reenvíos.
    async invalidar({ usuarioId, verificacionId } = {}) {
      if (typeof usuarioId !== 'string' || !USER_ID.test(usuarioId) ||
          typeof verificacionId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(verificacionId)) return { ok: false };
      return withTransaction(async (connection) => {
        const [result] = await connection.execute(
          `UPDATE verificaciones_email SET invalidado_en = ?
           WHERE id = ? AND usuario_id = ? AND consumido_en IS NULL AND invalidado_en IS NULL`,
          [now(), verificacionId, usuarioId]);
        return { ok: Number(result.affectedRows) === 1 };
      });
    }
  };
}

module.exports = { createVerificationRepository };
