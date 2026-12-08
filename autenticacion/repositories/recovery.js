'use strict';

const crypto = require('crypto');

const GENERIC = 'Recuperación no disponible';
const MAX_ATTEMPTS = 5;
// Un envío cada 60 s y como máximo cinco por hora, contando el inicial.
const RESEND_COOLDOWN_MS = 60 * 1000;
const SEND_WINDOW_MS = 60 * 60 * 1000;
const MAX_SENDS = 5;
const HEX16 = /^[0-9a-f]{32}$/;

function sameHash(stored, provided) {
  if (!Buffer.isBuffer(stored) || stored.length !== 32 ||
      !Buffer.isBuffer(provided) || provided.length !== 32) return false;
  return crypto.timingSafeEqual(stored, provided);
}

function createRecoveryRepository({ getConnection, now = () => new Date() } = {}) {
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
    // Solicitud silenciosa: siempre responde igual exista o no la cuenta.
    async request({ correo, id, secretoHmac, claveVersion, expiraEn, correlationId } = {}) {
      if (typeof correo !== 'string' || !correo ||
          typeof id !== 'string' || !HEX16.test(id) ||
          !Buffer.isBuffer(secretoHmac) || secretoHmac.length !== 32 ||
          !Number.isInteger(claveVersion) || claveVersion < 1 ||
          !(expiraEn instanceof Date) || Number.isNaN(expiraEn.getTime())) return { sent: false };

      return withTransaction(async (connection) => {
        const [users] = await connection.execute(
          `SELECT u.id, u.correo_verificado_en, u.habilitado
 FROM usuarios u
 JOIN roles ro ON ro.id = u.rol_id
 WHERE u.correo_normalizado = ?
 AND ro.codigo = 'cliente'
 FOR UPDATE OF u FOR SHARE OF ro`, [correo]);
        if (!Array.isArray(users) || users.length !== 1) return { sent: false };
        const user = users[0];
        if (user.habilitado !== 1 || user.correo_verificado_en === null) return { sent: false };

        const at = now();
        const since = new Date(at.getTime() - SEND_WINDOW_MS);
        // El bloqueo de la fila del usuario serializa las solicitudes
        // simultáneas: dos peticiones concurrentes no pueden superar el límite.
        const [recent] = await connection.execute(
          'SELECT COUNT(*) AS total, MAX(solicitado_en) AS ultimo FROM envios_recuperacion WHERE usuario_id = ? AND solicitado_en > ?',
          [user.id, since]);
        if (Number(recent[0].total) >= MAX_SENDS) return { sent: false };
        const ultimo = recent[0].ultimo;
        if (ultimo instanceof Date && at.getTime() - ultimo.getTime() < RESEND_COOLDOWN_MS) return { sent: false };

        await connection.execute(
          `UPDATE recuperaciones_contrasena SET invalidado_en = ?
           WHERE usuario_id = ? AND consumido_en IS NULL AND invalidado_en IS NULL`,
          [at, user.id]);

        await connection.execute(
          `INSERT INTO recuperaciones_contrasena
             (id, usuario_id, secreto_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en)
           VALUES (?, ?, ?, ?, 0, ?, ?)`,
          [Buffer.from(id, 'hex'), user.id, secretoHmac, claveVersion, at, expiraEn]);
        await connection.execute(
          'INSERT INTO envios_recuperacion (usuario_id, recuperacion_id, solicitado_en) VALUES (?, ?, ?)',
          [user.id, Buffer.from(id, 'hex'), at]);
        await connection.execute(
          `INSERT INTO auditoria_autenticacion
             (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
           VALUES (NULL, ?, 'recuperacion_solicitada', 'exito', NULL, ?, ?)`,
          [user.id, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);
        return { sent: true, usuarioId: String(user.id) };
      });
    },

    async confirm({ correo, secretoHmac, hashNuevo, correlationId } = {}) {
      if (typeof correo !== 'string' || !correo ||
          !Buffer.isBuffer(secretoHmac) || secretoHmac.length !== 32 ||
          typeof hashNuevo !== 'string' || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hashNuevo)) {
        return { ok: false };
      }

      return withTransaction(async (connection) => {
        const [rows] = await connection.execute(
          `SELECT r.id, r.usuario_id, r.secreto_hmac, r.intentos_fallidos, r.expira_en
           FROM recuperaciones_contrasena r
JOIN usuarios u ON u.id = r.usuario_id
JOIN roles ro ON ro.id = u.rol_id
WHERE u.correo_normalizado = ?
  AND u.habilitado = 1
  AND u.correo_verificado_en IS NOT NULL
  AND ro.codigo = 'cliente'
  AND r.consumido_en IS NULL
  AND r.invalidado_en IS NULL
ORDER BY r.creado_en DESC, r.id DESC
LIMIT 1 FOR UPDATE OF r, u FOR SHARE OF ro`, [correo]);
        if (!Array.isArray(rows) || rows.length !== 1) return { ok: false };
        const row = rows[0];
        const at = now();
        if (Number(row.intentos_fallidos) >= MAX_ATTEMPTS) return { ok: false };
        if (!(row.expira_en instanceof Date) || row.expira_en.getTime() <= at.getTime()) return { ok: false };

        if (!sameHash(row.secreto_hmac, secretoHmac)) {
          await connection.execute(
            'UPDATE recuperaciones_contrasena SET intentos_fallidos = intentos_fallidos + 1 WHERE id = ?', [row.id]);
          return { ok: false };
        }

        const [consumed] = await connection.execute(
          'UPDATE recuperaciones_contrasena SET consumido_en = ? WHERE id = ? AND consumido_en IS NULL',
          [at, row.id]);
        // Un código es de un solo uso: si otro proceso lo consumió primero, no se
        // cambia la contraseña ni se revocan sesiones.
        if (Number(consumed.affectedRows) !== 1) return { ok: false };

        await connection.execute(
          'UPDATE credenciales SET hash_bcrypt = ?, cambiado_en = ? WHERE usuario_id = ?',
          [hashNuevo, at, row.usuario_id]);
        // Cambio de contraseña revoca todas las sesiones y renovaciones vigentes.
        const [updated] = await connection.execute(
  'UPDATE credenciales SET hash_bcrypt = ?, cambiado_en = ? WHERE usuario_id = ?',
  [hashNuevo, at, row.usuario_id]);

if (Number(updated.affectedRows) !== 1) {
  throw new Error(GENERIC);
};
        await connection.execute(
          `UPDATE renovaciones_sesion r JOIN sesiones s ON s.id = r.sesion_id
           SET r.revocada_en = ? WHERE s.usuario_id = ? AND r.revocada_en IS NULL`,
          [at, row.usuario_id]);
        await connection.execute(
          `INSERT INTO auditoria_autenticacion
             (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
           VALUES (NULL, ?, 'recuperacion_confirmada', 'exito', NULL, ?, ?)`,
          [row.usuario_id, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);
        return { ok: true, usuarioId: String(row.usuario_id) };
      });
    },

    // Si el envío del correo falla, el código recién creado se invalida para que
    // no quede utilizable. El envío permanece contado: el fallo no amplía el
    // límite de reenvíos.
    async invalidar({ id } = {}) {
      if (typeof id !== 'string' || !HEX16.test(id)) return { ok: false };
      return withTransaction(async (connection) => {
        const [result] = await connection.execute(
          `UPDATE recuperaciones_contrasena SET invalidado_en = ?
           WHERE id = ? AND consumido_en IS NULL AND invalidado_en IS NULL`,
          [now(), Buffer.from(id, 'hex')]);
        return { ok: Number(result.affectedRows) === 1 };
      });
    }
  };
}

module.exports = { createRecoveryRepository };
