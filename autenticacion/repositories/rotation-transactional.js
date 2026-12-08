'use strict';

const crypto = require('crypto');
const { confirmPostcommit } = require('./postcommit-validity');
const { createCommitReconciliation } = require('./commit-reconciliation');
const { correoAdmisible } = require('../services/verification-policy');
const SQL = Object.freeze({
  utcNow: `SELECT UTC_TIMESTAMP(6) AS ahora_utc`,
  locate: `SELECT r.sesion_id, s.usuario_id FROM renovaciones_sesion r
    JOIN sesiones s ON s.id = r.sesion_id WHERE r.secreto_hash = ?`,
  lockUser: `SELECT u.id, u.habilitado, u.correo_verificado_en, r.codigo AS rol
    FROM usuarios u JOIN roles r ON r.id = u.rol_id WHERE u.id = ? FOR UPDATE OF u FOR SHARE OF r`,
  lockSession: `SELECT id, usuario_id, expira_en, revocada_en FROM sesiones WHERE id = ? FOR UPDATE`,
  lockRenewal: `SELECT id, sesion_id, emitida_en, expira_en, utilizada_en, revocada_en
    FROM renovaciones_sesion WHERE secreto_hash = ? FOR UPDATE`,
  consume: `UPDATE renovaciones_sesion SET utilizada_en = ? WHERE id = ?
    AND utilizada_en IS NULL AND revocada_en IS NULL AND expira_en > ?`,
  insert: `INSERT INTO renovaciones_sesion (id, sesion_id, secreto_hash, emitida_en, expira_en)
    VALUES (?, ?, ?, ?, ?)`,
  revokeSession: `UPDATE sesiones SET revocada_en = ? WHERE id = ? AND revocada_en IS NULL`,
  revokeFamily: `UPDATE renovaciones_sesion SET revocada_en = ? WHERE sesion_id = ? AND revocada_en IS NULL`
});
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const USER = /^[1-9][0-9]{0,19}$/;
const bad = () => { throw new Error('Renovación no disponible'); };
const bytes = (v, n) => Buffer.isBuffer(v) && v.length === n;
const same = (a, b) => bytes(a, 16) && bytes(b, 16) && a.equals(b);
const instances = new WeakSet();
function isTransactionalRotation(value) {
  return value !== null && typeof value === 'object' && instances.has(value);
}
function createTransactionalRotation({ manager, now, randomBytes, permitirClienteNoVerificado = false } = {}) {
  if (!manager || typeof manager.run !== 'function' || typeof randomBytes !== 'function') bad();
  const reconciliation = createCommitReconciliation({ manager });
  function random(n) {
    const b = randomBytes(n);
    if (!bytes(b, n)) bad();
    return b;
  }
  async function query(tx, sql, params) {
    const result = await tx.execute(sql, params);
    if (!Array.isArray(result)) bad();
    return result[0];
  }
  function rows(value) { if (!Array.isArray(value) || value.length > 1) bad(); return value[0]; }
  function date(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) bad();
    return value.getTime();
  }
  function one(value) { if (!value || value.affectedRows !== 1) bad(); }
  async function databaseClock(tx) {
    const value = rows(await query(tx, SQL.utcNow, []));
    if (!value) bad();
    return new Date(date(value.ahora_utc));
  }
  const rotation = Object.freeze({
    async rotate(token) {
      if (typeof token !== 'string' || !SECRET.test(token)) return { ok: false };
      try {
        const hash = crypto.createHash('sha256').update(token, 'utf8').digest();
        const nextSecret = random(32).toString('base64url');
        const nextId = random(16);
        const nextHash = crypto.createHash('sha256').update(nextSecret, 'utf8').digest();
        if (hash.equals(nextHash)) bad();
        let identity;
        let result;
        try { result = await manager.run(async (tx) => {
          // La búsqueda inicial no autoriza; todas las identidades se comprueban bajo lock.
          const found = rows(await query(tx, SQL.locate, [hash]));
          if (!found) return { ok: false };
          const uid = String(found.usuario_id);
          if (!USER.test(uid) || !bytes(found.sesion_id, 16)) bad();
          const user = rows(await query(tx, SQL.lockUser, [uid]));
          const session = rows(await query(tx, SQL.lockSession, [found.sesion_id]));
          const renewal = rows(await query(tx, SQL.lockRenewal, [hash]));
          if (!user || !session || !renewal || String(user.id) !== uid ||
              String(session.usuario_id) !== uid || !same(session.id, found.sesion_id) ||
              !same(renewal.sesion_id, found.sesion_id) || !bytes(renewal.id, 16)) bad();
          const at = await databaseClock(tx);
          const sessionExpiry = date(session.expira_en);
          const renewalExpiry = date(renewal.expira_en);
          const issued = date(renewal.emitida_en);
          // Reutilización y estados inválidos revocan toda la familia sin lanzar
          // excepción: el gestor debe confirmar estas dos escrituras juntas.
          const valid = renewal.utilizada_en === null && renewal.revocada_en === null &&
            session.revocada_en === null && sessionExpiry > at.getTime() &&
            renewalExpiry > at.getTime() && renewalExpiry <= sessionExpiry && issued <= at.getTime() &&
            (user.habilitado === 1 || user.habilitado === true) &&
            correoAdmisible(user.rol, user.correo_verificado_en, at.getTime(), permitirClienteNoVerificado) &&
            ['administrador', 'cajero', 'cliente', 'repartidor'].includes(user.rol);
          if (!valid) {
            const sessionUpdate = await query(tx, SQL.revokeSession, [at, found.sesion_id]);
            const familyUpdate = await query(tx, SQL.revokeFamily, [at, found.sesion_id]);
            if (!sessionUpdate || ![0, 1].includes(sessionUpdate.affectedRows) || !familyUpdate ||
                !Number.isInteger(familyUpdate.affectedRows) || familyUpdate.affectedRows < 0) bad();
            return { ok: false };
          }
          one(await query(tx, SQL.consume, [at, renewal.id, at]));
          one(await query(tx, SQL.insert, [nextId, found.sesion_id, nextHash, at, session.expira_en]));
          identity = { sessionId: Buffer.from(found.sesion_id), previousId: Buffer.from(renewal.id),
            renewalId: Buffer.from(nextId), renewalHash: Buffer.from(nextHash), userId: uid };
          const after = (await databaseClock(tx)).getTime();
          if (after < at.getTime() || after >= renewalExpiry || after >= sessionExpiry) bad();
          return { ok: true, at: at.getTime(), expiresAt: sessionExpiry, previousExpiry: renewalExpiry, sessionId: found.sesion_id.toString('hex'),
            userId: uid, role: user.rol };
        }); } catch (error) {
          if (error && error.code === 'COMMIT_UNKNOWN' && identity) await reconciliation.reconcileRotation(identity);
          return { ok: false };
        }
        if (!result.ok) return { ok: false };
        if (!await confirmPostcommit({ manager, sessionId: Buffer.from(result.sessionId, 'hex'), renewalId: nextId,
          renewalHash: nextHash, userId: result.userId, notBefore: new Date(result.at),
          deadline: new Date(result.previousExpiry), expiresAt: new Date(result.expiresAt) })) {
          if (identity) await reconciliation.reconcileRotation(identity);
          return { ok: false };
        }
        return { ok: true, sessionId: result.sessionId, userId: result.userId, role: result.role,
          renewal: nextSecret, expiresAt: new Date(result.expiresAt) };
      } catch (_) { return { ok: false }; }
    }
  });
  instances.add(rotation);
  return rotation;
}
module.exports = { createTransactionalRotation, isTransactionalRotation, SQL };
