'use strict';

const crypto = require('crypto');

// Usa claves y filas distintas a las del login. El lock global serializa todas
// las instancias que compartan la misma base y clave; no se utilizan IP ni headers.
const SQL = Object.freeze({
  coordinate: `INSERT INTO intentos_coordinacion (ambito, clave_version, clave_hmac, actualizada_en)
    VALUES ('ip', 1, ?, UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE actualizada_en = actualizada_en`,
  lock: `SELECT ambito FROM intentos_coordinacion WHERE ambito = 'ip' AND clave_version = 1 AND clave_hmac = ? FOR UPDATE`,
  clock: 'SELECT UTC_TIMESTAMP(6) AS ahora_utc',
  count: `SELECT solicitud_id FROM intentos_autenticacion WHERE ambito = 'ip' AND clave_version = 1
    AND clave_hmac = ? AND estado = 'fallido' AND confirmada_en > ? AND confirmada_en <= ? FOR UPDATE`,
  insert: `INSERT INTO intentos_autenticacion (solicitud_id, ambito, clave_version, clave_hmac, reservada_en, vence_en, estado, confirmada_en)
    VALUES (?, 'ip', 1, ?, ?, ?, 'fallido', ?)`
});

function createRegistrationLimit({ manager, key, randomBytes = crypto.randomBytes } = {}) {
  if (!manager || typeof manager.run !== 'function' || !Buffer.isBuffer(key) || key.length < 32) throw new Error('Límite no disponible');
  const hash = crypto.createHmac('sha256', key).update('basicmarket:rf01:registro:global:v1').digest();
  return Object.freeze({
    async reserve() {
      return manager.run(async (tx) => {
        await tx.execute(SQL.coordinate, [hash]);
        const [locked] = await tx.execute(SQL.lock, [hash]);
        if (!Array.isArray(locked) || locked.length !== 1 || locked[0].ambito !== 'ip') throw new Error('Límite no disponible');
        const [clock] = await tx.execute(SQL.clock, []);
        const at = clock && clock[0] && clock[0].ahora_utc;
        if (!Array.isArray(clock) || clock.length !== 1 || !(at instanceof Date) || !Number.isFinite(at.getTime())) throw new Error('Límite no disponible');
        const [rows] = await tx.execute(SQL.count, [hash, new Date(at.getTime() - 15 * 60 * 1000), at]);
        if (!Array.isArray(rows)) throw new Error('Límite no disponible');
        if (rows.length >= 30) return false;
        const id = randomBytes(16);
        if (!Buffer.isBuffer(id) || id.length !== 16) throw new Error('Límite no disponible');
        const [inserted] = await tx.execute(SQL.insert, [id, hash, at, new Date(at.getTime() + 30000), at]);
        if (!inserted || inserted.affectedRows !== 1) throw new Error('Límite no disponible');
        return true;
      });
    }
  });
}

module.exports = { createRegistrationLimit, SQL };
