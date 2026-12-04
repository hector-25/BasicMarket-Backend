'use strict';

// Prototipo para el alta de sesión del login. Solo un gestor respaldado por un
// proveedor exclusivo y sin reconexión puede prestar la conexión nueva requerida.
// No autentica, no reintenta el alta y nunca devuelve credenciales.
const SQL = Object.freeze({
  session: `SELECT id, usuario_id, revocada_en FROM sesiones WHERE id = ? FOR UPDATE`,
  renewal: `SELECT id, sesion_id FROM renovaciones_sesion WHERE id = ? FOR UPDATE`,
  rotationRenewal: `SELECT id, sesion_id, secreto_hash, utilizada_en FROM renovaciones_sesion WHERE id = ? FOR UPDATE`,
  audit: `SELECT sujeto_usuario_id, accion, resultado FROM auditoria_autenticacion
    WHERE correlacion_id = ? FOR SHARE`,
  revokeSession: `UPDATE sesiones SET revocada_en = UTC_TIMESTAMP(6)
    WHERE id = ? AND revocada_en IS NULL`,
  revokeFamily: `UPDATE renovaciones_sesion SET revocada_en = UTC_TIMESTAMP(6)
    WHERE sesion_id = ? AND revocada_en IS NULL`
});

const inconclusive = () => ({ status: 'inconcluso' });
const bytes = (value) => Buffer.isBuffer(value) && value.length === 16;
const same = (a, b) => bytes(a) && bytes(b) && a.equals(b);
const invalid = () => { throw new Error('Reconciliación no disponible'); };

function createCommitReconciliation({ manager } = {}) {
  if (!manager || typeof manager.run !== 'function') invalid();
  async function query(tx, sql, params) {
    const result = await tx.execute(sql, params);
    if (!Array.isArray(result)) invalid();
    return result[0];
  }
  function single(rows) {
    if (!Array.isArray(rows) || rows.length > 1) invalid();
    return rows[0];
  }
  return Object.freeze({
    async reconcileRotation({ sessionId, previousId, renewalId, renewalHash, userId } = {}) {
      if (!bytes(sessionId) || !bytes(previousId) || !bytes(renewalId) ||
          !Buffer.isBuffer(renewalHash) || renewalHash.length !== 32 ||
          !/^[1-9][0-9]{0,19}$/.test(String(userId)) || same(previousId, renewalId)) return inconclusive();
      const sid = Buffer.from(sessionId), old = Buffer.from(previousId), rid = Buffer.from(renewalId), hash = Buffer.from(renewalHash);
      try {
        return await manager.run(async (tx) => {
          const session = single(await query(tx, SQL.session, [sid]));
          const previous = single(await query(tx, SQL.rotationRenewal, [old]));
          const renewal = single(await query(tx, SQL.rotationRenewal, [rid]));
          // Una lectura vacía no demuestra rollback; tampoco existe correlación persistente de rotación.
          if (!session || !previous || !renewal || !same(session.id, sid) ||
              String(session.usuario_id) !== String(userId) || !same(previous.id, old) ||
              !same(previous.sesion_id, sid) || previous.utilizada_en === null || previous.utilizada_en === undefined ||
              !same(renewal.id, rid) || !same(renewal.sesion_id, sid) ||
              !Buffer.isBuffer(renewal.secreto_hash) || !renewal.secreto_hash.equals(hash) ||
              (session.revocada_en !== null && (!(session.revocada_en instanceof Date) ||
                !Number.isFinite(session.revocada_en.getTime())))) return inconclusive();
          const s = await query(tx, SQL.revokeSession, [sid]);
          const f = await query(tx, SQL.revokeFamily, [sid]);
          if (!s || s.affectedRows !== (session.revocada_en === null ? 1 : 0) ||
              !f || !Number.isInteger(f.affectedRows) || f.affectedRows < 0) invalid();
          return { status: 'revocacion_confirmada' };
        });
      } catch (_) { return inconclusive(); }
    },
    async reconcileLogin({ sessionId, renewalId, correlationId } = {}) {
      if (!bytes(sessionId) || !bytes(renewalId) || !bytes(correlationId)) return inconclusive();
      // Copias para que una mutación del caller durante los awaits no cambie el objetivo.
      const sid = Buffer.from(sessionId), rid = Buffer.from(renewalId), cid = Buffer.from(correlationId);
      try {
        return await manager.run(async (tx) => {
          const session = single(await query(tx, SQL.session, [sid]));
          if (!session) return inconclusive();
          const renewal = single(await query(tx, SQL.renewal, [rid]));
          if (!renewal) return inconclusive();
          const audit = single(await query(tx, SQL.audit, [cid]));
          if (!audit || !same(session.id, sid) || !same(renewal.id, rid) ||
              !same(renewal.sesion_id, sid) || !/^[1-9][0-9]{0,19}$/.test(String(session.usuario_id)) ||
              String(audit.sujeto_usuario_id) !== String(session.usuario_id) ||
              audit.accion !== 'inicio_sesion' || audit.resultado !== 'exito' ||
              (session.revocada_en !== null && (!(session.revocada_en instanceof Date) ||
                !Number.isFinite(session.revocada_en.getTime())))) return inconclusive();
          const sessionUpdate = await query(tx, SQL.revokeSession, [sid]);
          const familyUpdate = await query(tx, SQL.revokeFamily, [sid]);
          if (!sessionUpdate || sessionUpdate.affectedRows !== (session.revocada_en === null ? 1 : 0) ||
              !familyUpdate || !Number.isInteger(familyUpdate.affectedRows) || familyUpdate.affectedRows < 0) invalid();
          return { status: 'revocacion_confirmada' };
        });
      } catch (_) { return inconclusive(); }
    }
  });
}

module.exports = { createCommitReconciliation, SQL };
