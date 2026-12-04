'use strict';

const { diagnostic } = require('../diagnostic');

// Preparación aislada: el gestor debe adquirir conexión exclusiva nueva por run.
const SQL = Object.freeze({
  rows: `SELECT s.id AS sesion_id, s.usuario_id, s.creada_en, s.expira_en AS sesion_expira,
    s.revocada_en AS sesion_revocada, r.id AS renovacion_id, r.sesion_id AS renovacion_sesion,
    r.secreto_hash, r.emitida_en, r.expira_en AS renovacion_expira,
    r.utilizada_en, r.revocada_en AS renovacion_revocada
    FROM sesiones s JOIN renovaciones_sesion r ON r.sesion_id = s.id
    WHERE s.id = ? AND r.id = ? FOR SHARE`,
  validity: `SELECT s.expira_en > UTC_TIMESTAMP(6) AS sesion_vigente,
    r.expira_en > UTC_TIMESTAMP(6) AS renovacion_vigente
    FROM sesiones s JOIN renovaciones_sesion r ON r.sesion_id = s.id
    WHERE s.id = ? AND r.id = ? FOR SHARE`,
  utcNow: `SELECT UTC_TIMESTAMP(6) AS ahora_utc`
});
const bytes = (value, size) => Buffer.isBuffer(value) && value.length === size;
const same = (a, b, size) => bytes(a, size) && bytes(b, size) && a.equals(b);
const date = (value) => value instanceof Date && Number.isFinite(value.getTime()) ? value.getTime() : NaN;
// mysql2 con supportBigNumbers + bigNumberStrings representa LONGLONG como
// texto. Aceptar únicamente los dos valores exactos que representan SQL TRUE.
const sqlTrue = value => value === 1 || value === '1';
function reject(stage) { diagnostic(stage); return false; }

async function confirmPostcommit({ manager, sessionId, renewalId, renewalHash, userId, notBefore, deadline, expiresAt } = {}) {
  if (!manager || typeof manager.run !== 'function' || !bytes(sessionId, 16) || !bytes(renewalId, 16) ||
      !bytes(renewalHash, 32) || !/^[1-9][0-9]{0,19}$/.test(String(userId)) ||
      !Number.isFinite(date(notBefore)) || !Number.isFinite(date(deadline)) || !Number.isFinite(date(expiresAt))) return reject('postcommit_entrada');
  try {
    // No devolver true hasta que también se confirme el commit de esta lectura.
    return await manager.run(async (tx) => {
      const result = await tx.execute(SQL.rows, [sessionId, renewalId]);
      if (!Array.isArray(result) || !Array.isArray(result[0]) || result[0].length !== 1) return reject('postcommit_filas');
      const row = result[0][0];
      // Una sentencia posterior al primer lock evita usar un reloj fijado antes de esperar el lock.
      const validity = await tx.execute(SQL.validity, [sessionId, renewalId]);
      if (!Array.isArray(validity) || !Array.isArray(validity[0]) || validity[0].length !== 1 ||
          !validity[0][0] || !sqlTrue(validity[0][0].sesion_vigente) ||
          !sqlTrue(validity[0][0].renovacion_vigente)) return reject('postcommit_vigencia_sql');
      if (validity[0][0].sesion_vigente === '1' || validity[0][0].renovacion_vigente === '1') {
        diagnostic('postcommit_vigencia_texto');
      }
      const clockResult = await tx.execute(SQL.utcNow, []);
      if (!row || !Array.isArray(clockResult) || !Array.isArray(clockResult[0]) ||
          clockResult[0].length !== 1 || !clockResult[0][0]) return reject('postcommit_reloj_sql');
      const at = date(clockResult[0][0].ahora_utc), created = date(row.creada_en), issued = date(row.emitida_en),
        sessionEnd = date(row.sesion_expira), renewalEnd = date(row.renovacion_expira);
      if (!same(row.sesion_id, sessionId, 16) || !same(row.renovacion_id, renewalId, 16) ||
          !same(row.renovacion_sesion, sessionId, 16) || !same(row.secreto_hash, renewalHash, 32) ||
          String(row.usuario_id) !== String(userId)) return reject('postcommit_identidad');
      if (row.sesion_revocada !== null || row.renovacion_revocada !== null || row.utilizada_en !== null)
        return reject('postcommit_estado');
      if (![at, created, issued, sessionEnd, renewalEnd].every(Number.isFinite)) return reject('postcommit_fechas_tipo');
      if (!(at >= date(notBefore) && created <= at && issued <= at && issued >= created &&
          at < date(deadline) && at < sessionEnd && at < renewalEnd &&
          sessionEnd === date(expiresAt) && renewalEnd <= sessionEnd)) return reject('postcommit_fechas_vigencia');
      return true;
    }) === true;
  } catch (error) { diagnostic('postcommit_transaccion', error); return false; }
}

module.exports = { confirmPostcommit, SQL };
