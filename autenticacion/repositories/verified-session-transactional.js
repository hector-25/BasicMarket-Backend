'use strict';

// Prototipo aislado: no verifica contraseñas, no firma tokens y no abre conexiones.
// Su caller confiable debe haber ejecutado bcrypt fuera de la transacción y
// propagar toda excepción para forzar rollback. No es un flujo de login completo.
const GENERIC = 'Autenticación no disponible';
const { correoAdmisible } = require('../services/verification-policy');
const SQL = Object.freeze({
  utcNow: `SELECT UTC_TIMESTAMP(6) AS ahora_utc`,
  lockUser: `SELECT u.id, u.correo_normalizado, u.habilitado, u.correo_verificado_en,
    r.codigo AS rol FROM usuarios u JOIN roles r ON r.id = u.rol_id
    WHERE u.id = ? FOR UPDATE OF u FOR SHARE OF r`,
  lockCredential: `SELECT hash_bcrypt, cambiado_en FROM credenciales WHERE usuario_id = ? FOR UPDATE`,
  insertSession: `INSERT INTO sesiones (id, usuario_id, creada_en, expira_en) VALUES (?, ?, ?, ?)`,
  insertRenewal: `INSERT INTO renovaciones_sesion (id, sesion_id, secreto_hash, emitida_en, expira_en)
    VALUES (?, ?, ?, ?, ?)`,
  audit: `INSERT INTO auditoria_autenticacion
    (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
    VALUES (?, ?, ?, ?, ?, ?, ?)`
});
const MAX_MS = 8 * 60 * 60 * 1000;

function createVerifiedSessionTransaction({ attempts, permitirClienteNoVerificado = false } = {}) {
  if (!attempts || typeof attempts.confirm !== 'function') throw new Error(GENERIC);
  function fail() { throw new Error(GENERIC); }
  function date(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) fail();
    return value.getTime();
  }
  function bytes(value, size) { return Buffer.isBuffer(value) && value.length === size; }
  async function query(tx, sql, args) {
    if (!tx || typeof tx.execute !== 'function') fail();
    const result = await tx.execute(sql, args);
    if (!Array.isArray(result)) fail();
    return result[0];
  }
  function one(result) { if (!result || result.affectedRows !== 1) fail(); }
  async function clock(tx) {
    const rows = await query(tx, SQL.utcNow, []);
    if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]) fail();
    return date(rows[0].ahora_utc);
  }

  return Object.freeze({
    async create(tx, { snapshot, attempt, reservationExpiresAt, sessionId, renewalId, renewalHash, expiresAt } = {}) {
      try {
        if (!snapshot || !/^[1-9][0-9]{0,19}$/.test(String(snapshot.id)) ||
            typeof snapshot.correo !== 'string' || !attempt || attempt.correo !== snapshot.correo ||
            typeof snapshot.hash !== 'string' || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(snapshot.hash) ||
            !bytes(sessionId, 16) || !bytes(renewalId, 16) || !bytes(renewalHash, 32) ||
            !bytes(attempt.solicitudId, 16)) fail();
        const changedAt = date(snapshot.cambiadoEn);
        const reservationExpiry = date(reservationExpiresAt);
        const end = date(expiresAt);
        // Orden: coordinación de intentos, usuario, credencial, sesión, renovación.
        const confirmation = await attempts.confirm(tx, attempt, 'exito');
        if (!confirmation || confirmation.confirmed !== true) fail();
        const users = await query(tx, SQL.lockUser, [String(snapshot.id)]);
        if (!Array.isArray(users) || users.length !== 1) fail();
        const user = users[0];
        const creds = await query(tx, SQL.lockCredential, [String(snapshot.id)]);
        if (!Array.isArray(creds) || creds.length !== 1) fail();
        const credential = creds[0];
        const at = await clock(tx);
        if (String(user.id) !== String(snapshot.id) || user.correo_normalizado !== snapshot.correo ||
            (user.habilitado !== 1 && user.habilitado !== true) ||
            !['administrador', 'cajero', 'cliente', 'repartidor'].includes(user.rol) || user.rol !== snapshot.rol ||
            !correoAdmisible(user.rol, user.correo_verificado_en, at, permitirClienteNoVerificado) || credential.hash_bcrypt !== snapshot.hash ||
            date(credential.cambiado_en) !== changedAt || changedAt > at ||
            at >= reservationExpiry || end <= at || end - at > MAX_MS) fail();
        const created = new Date(at);
        one(await query(tx, SQL.insertSession, [sessionId, String(snapshot.id), created, expiresAt]));
        one(await query(tx, SQL.insertRenewal, [renewalId, sessionId, renewalHash, created, expiresAt]));
        one(await query(tx, SQL.audit, [String(snapshot.id), String(snapshot.id),
          'inicio_sesion', 'exito', null, attempt.solicitudId, created]));
        const after = await clock(tx);
        if (after < at || after >= reservationExpiry || after >= end) fail();
        return { prepared: true };
      } catch (_) { throw new Error(GENERIC); }
    }
  });
}

module.exports = { createVerifiedSessionTransaction, SQL };
