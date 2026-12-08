'use strict';

const crypto = require('crypto');
const { SESSION_MAX_MS, RENEWAL_SECRET_BYTES } = require('../config/security');

const GENERIC = 'Repositorio no disponible';
const HEX_ID = /^[0-9a-f]{32}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const USER_ID = /^[1-9][0-9]{0,19}$/;

const SQL = Object.freeze({
  insertSession: `INSERT INTO sesiones (id, usuario_id, creada_en, expira_en) VALUES (?, ?, ?, ?)`,
  findActive: `SELECT s.id AS sesion_id, s.expira_en AS sesion_expira, u.id AS usuario_id,
    u.habilitado, u.correo_verificado_en, r.codigo AS rol
    FROM sesiones s
    JOIN usuarios u ON u.id = s.usuario_id
    JOIN roles r ON r.id = u.rol_id
    WHERE s.id = ? AND s.revocada_en IS NULL AND s.expira_en > ?`,
  revokeSession: `UPDATE sesiones SET revocada_en = ? WHERE id = ? AND revocada_en IS NULL`,
  revokeRenewals: `UPDATE renovaciones_sesion SET revocada_en = ? WHERE sesion_id = ? AND revocada_en IS NULL`,
  lockSession: `SELECT expira_en FROM sesiones
    WHERE id = ? AND revocada_en IS NULL AND expira_en > ? FOR UPDATE`,
  insertRenewal: `INSERT INTO renovaciones_sesion (id, sesion_id, secreto_hash, emitida_en, expira_en)
    VALUES (?, ?, ?, ?, ?)`,
  lockRenewal: `SELECT sesion_id FROM renovaciones_sesion WHERE secreto_hash = ? FOR UPDATE`,
  consumeRenewal: `UPDATE renovaciones_sesion r JOIN sesiones s ON s.id = r.sesion_id
    SET r.utilizada_en = ?
    WHERE r.secreto_hash = ? AND r.sesion_id = ? AND r.utilizada_en IS NULL
      AND r.revocada_en IS NULL AND r.expira_en > ?
      AND s.revocada_en IS NULL AND s.expira_en > ?`
});

function sha256(secret) {
  return crypto.createHash('sha256').update(secret, 'utf8').digest();
}

function toHex(value) {
  if (Buffer.isBuffer(value)) {
    if (value.length !== 16) throw new Error(GENERIC);
    return value.toString('hex');
  }
  if (typeof value === 'string' && HEX_ID.test(value)) return value;
  throw new Error(GENERIC);
}

function createSessionsRepository({ getConnection, now = () => new Date(), randomBytes = crypto.randomBytes } = {}) {
  if (typeof getConnection !== 'function' || typeof now !== 'function' || typeof randomBytes !== 'function') {
    throw new Error(GENERIC);
  }

  function clock() {
    const value = now();
    if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw new Error(GENERIC);
    return value;
  }

  function random(size) {
    const value = randomBytes(size);
    if (!Buffer.isBuffer(value) || value.length !== size) throw new Error(GENERIC);
    return value;
  }

  function hexId(value) {
    if (typeof value !== 'string' || !HEX_ID.test(value)) throw new Error(GENERIC);
    return value;
  }

  function affected(result) {
    return Number(result && result.affectedRows);
  }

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

  async function withTransaction(work) {
    let connection;
    let phase = 'acquire';
    try {
      connection = await getConnection();
      phase = 'begin';
      await connection.beginTransaction();
      phase = 'work';
      const result = await work(connection);
      phase = 'commit';
      await connection.commit();
      phase = 'committed';
      try { await connection.release(); } catch (_) {
        try { connection.destroy(); } catch (_) { /* sin detalle */ }
      }
      connection = null;
      return result;
    } catch (_) {
      if (connection) {
        if (phase === 'work') {
          try {
            await connection.rollback();
            await connection.release();
          } catch (_) { try { connection.destroy(); } catch (_) { /* sin detalle */ } }
        } else {
          // BEGIN o COMMIT fallidos pueden haber llegado al servidor: no reutilizar
          // ni asumir que un rollback posterior demuestra el resultado.
          try { connection.destroy(); } catch (_) { /* sin detalle */ }
        }
      }
      throw new Error(GENERIC);
    }
  }

  return {
    // Crea la sesión. expira_en = min(creada + ttl, creada + 8 h, límite absoluto opcional).
    async createSession({ usuarioId, ttlMs, absoluteExpiresAt } = {}) {
      const id = usuarioId === undefined || usuarioId === null ? '' : String(usuarioId);
      if (!USER_ID.test(id)) throw new Error(GENERIC);
      const ttl = ttlMs === undefined ? SESSION_MAX_MS : ttlMs;
      if (!Number.isInteger(ttl) || ttl <= 0) throw new Error(GENERIC);
      if (absoluteExpiresAt !== undefined &&
          (!(absoluteExpiresAt instanceof Date) || Number.isNaN(absoluteExpiresAt.getTime()))) {
        throw new Error(GENERIC);
      }
      const creadaEn = clock();
      let expiraEn = new Date(creadaEn.getTime() + Math.min(ttl, SESSION_MAX_MS));
      if (absoluteExpiresAt && absoluteExpiresAt.getTime() < expiraEn.getTime()) {
        expiraEn = new Date(absoluteExpiresAt.getTime());
      }
      if (expiraEn.getTime() <= creadaEn.getTime()) throw new Error(GENERIC);
      const sessionId = random(16).toString('hex');
      await withConnection((connection) =>
        connection.execute(SQL.insertSession, [Buffer.from(sessionId, 'hex'), id, creadaEn, expiraEn]));
      return { sessionId, creadaEn, expiraEn };
    },

    // Sesión vigente con usuario habilitado/verificado y rol actual, o null.
    async findActiveSession(sessionId) {
      const id = hexId(sessionId);
      const at = clock();
      return withConnection(async (connection) => {
        const [rows] = await connection.execute(SQL.findActive, [Buffer.from(id, 'hex'), at]);
        if (!Array.isArray(rows) || rows.length > 1) throw new Error(GENERIC);
        const row = rows[0];
        if (!row) return null;
        return {
          sessionId: id,
          usuarioId: String(row.usuario_id),
          expiraEn: row.sesion_expira,
          user: {
            id: String(row.usuario_id),
            habilitado: row.habilitado === 1 || row.habilitado === true,
            verificado: row.correo_verificado_en === null ? false :
              row.correo_verificado_en instanceof Date && Number.isFinite(row.correo_verificado_en.getTime()) &&
                row.correo_verificado_en.getTime() <= at.getTime() ? true : null,
            rol: row.rol
          }
        };
      });
    },

    // Revocación idempotente: sesión y todas sus renovaciones en una sola transacción.
    async revokeSession(sessionId) {
      const id = hexId(sessionId);
      const at = clock();
      return withTransaction(async (connection) => {
        const [session] = await connection.execute(SQL.revokeSession, [at, Buffer.from(id, 'hex')]);
        await connection.execute(SQL.revokeRenewals, [at, Buffer.from(id, 'hex')]);
        return { revoked: affected(session) > 0 };
      });
    },

    async revokeRenewals(sessionId) {
      const id = hexId(sessionId);
      const at = clock();
      return withConnection(async (connection) => {
        const [result] = await connection.execute(SQL.revokeRenewals, [at, Buffer.from(id, 'hex')]);
        return { revoked: affected(result) > 0 };
      });
    },

    // Emite una renovación de un solo uso. Devuelve el secreto en claro una única vez;
    // en la base solo queda SHA-256(secreto) y la expiración de la sesión.
    async issueRenewal({ sessionId } = {}) {
      const id = hexId(sessionId);
      const emitidaEn = clock();
      const secret = random(RENEWAL_SECRET_BYTES).toString('base64url');
      if (!SECRET.test(secret)) throw new Error(GENERIC);
      const hash = sha256(secret);
      const renewalId = random(16).toString('hex');
      return withTransaction(async (connection) => {
        const [rows] = await connection.execute(SQL.lockSession, [Buffer.from(id, 'hex'), emitidaEn]);
        if (!Array.isArray(rows) || rows.length !== 1) return null;
        const expiraEn = rows[0].expira_en;
        if (!(expiraEn instanceof Date) || expiraEn.getTime() <= emitidaEn.getTime()) return null;
        await connection.execute(SQL.insertRenewal,
          [Buffer.from(renewalId, 'hex'), Buffer.from(id, 'hex'), hash, emitidaEn, expiraEn]);
        return { id: renewalId, secret, expiraEn };
      });
    },

    // Consumo atómico: un único UPDATE condicional; affectedRows === 1 es la única prueba de éxito.
    // Si el hash existe pero ya fue usado/revocado o la sesión no está vigente, se trata como
    // reutilización: se revoca la sesión y todas sus renovaciones en la misma transacción.
    async consumeRenewal({ token } = {}) {
      if (typeof token !== 'string' || !SECRET.test(token)) return { ok: false, reason: 'invalid' };
      const hash = sha256(token);
      const at = clock();
      return withTransaction(async (connection) => {
        const [rows] = await connection.execute(SQL.lockRenewal, [hash]);
        if (!Array.isArray(rows) || rows.length === 0) return { ok: false, reason: 'invalid' };
        if (rows.length > 1) throw new Error(GENERIC);
        const sessionId = toHex(rows[0].sesion_id);
        const [result] = await connection.execute(SQL.consumeRenewal,
          [at, hash, Buffer.from(sessionId, 'hex'), at, at]);
        if (affected(result) === 1) return { ok: true, sessionId };
        await connection.execute(SQL.revokeSession, [at, Buffer.from(sessionId, 'hex')]);
        await connection.execute(SQL.revokeRenewals, [at, Buffer.from(sessionId, 'hex')]);
        return { ok: false, reason: 'reuse' };
      });
    }
  };
}

module.exports = { createSessionsRepository, SQL };
