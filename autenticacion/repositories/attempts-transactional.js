'use strict';

const crypto = require('crypto');
const net = require('net');

const GENERIC = 'Control de intentos no disponible';
const WINDOW_MS = 15 * 60 * 1000;
const TTL_MS = 30 * 1000;

// Consultas preparadas para el DDL propuesto, aún no validadas en MySQL.
const SQL = Object.freeze({
  coordinate: `INSERT INTO intentos_coordinacion (ambito, clave_version, clave_hmac, actualizada_en)
    VALUES (?, ?, ?, UTC_TIMESTAMP(6)) ON DUPLICATE KEY UPDATE actualizada_en = actualizada_en`,
  utcNow: `SELECT UTC_TIMESTAMP(6) AS ahora_utc`,
  lock: `SELECT ambito FROM intentos_coordinacion
    WHERE ambito = ? AND clave_version = ? AND clave_hmac = ? FOR UPDATE`,
  relevant: `SELECT solicitud_id FROM intentos_autenticacion
    WHERE ambito = ? AND clave_version = ? AND clave_hmac = ? AND
    ((estado = 'fallido' AND confirmada_en > ? AND confirmada_en <= ?) OR
     (estado = 'pendiente' AND reservada_en <= ? AND vence_en > ?)) FOR UPDATE`,
  insert: `INSERT INTO intentos_autenticacion
    (solicitud_id, ambito, clave_version, clave_hmac, reservada_en, vence_en, estado, confirmada_en)
    VALUES (?, ?, ?, ?, ?, ?, 'pendiente', NULL)`,
  lockAttempt: `SELECT reservada_en, vence_en FROM intentos_autenticacion
    WHERE solicitud_id = ? AND ambito = ? AND clave_version = ? AND clave_hmac = ?
      AND estado = 'pendiente' AND confirmada_en IS NULL FOR UPDATE`,
  finish: `UPDATE intentos_autenticacion SET estado = ?, confirmada_en = UTC_TIMESTAMP(6)
    WHERE solicitud_id = ? AND ambito = ? AND clave_version = ? AND clave_hmac = ?
      AND estado = 'pendiente' AND confirmada_en IS NULL
      AND reservada_en <= UTC_TIMESTAMP(6) AND vence_en > UTC_TIMESTAMP(6)`
});

function createTransactionalAttempts({ versions, requiredVersions, writeVersion, canonicalizeIp } = {}) {
  const fail = () => { throw new Error(GENERIC); };
  if (!Array.isArray(versions) || !Array.isArray(requiredVersions) || !requiredVersions.length ||
      typeof canonicalizeIp !== 'function') fail();
  const validVersion = (v) => Number.isInteger(v) && v > 0 && v <= 65535;
  if (requiredVersions.some((v) => !validVersion(v)) ||
      new Set(requiredVersions).size !== requiredVersions.length || !validVersion(writeVersion)) fail();
  const keys = new Map();
  for (const item of versions) {
    if (!item || !validVersion(item.version) || keys.has(item.version) ||
        !Buffer.isBuffer(item.key) || item.key.length < 32) fail();
    keys.set(item.version, Buffer.from(item.key));
  }
  const required = [...requiredVersions].sort((a, b) => a - b);
  if (keys.size !== required.length || required.some((v) => !keys.has(v)) || !keys.has(writeVersion)) fail();

  function input({ correo, ip, solicitudId } = {}) {
    if (typeof correo !== 'string' || correo.length > 254 || correo !== correo.trim().toLowerCase() ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || typeof ip !== 'string' || !net.isIP(ip) ||
        !Buffer.isBuffer(solicitudId) || solicitudId.length !== 16) fail();
    const normalized = canonicalizeIp(ip);
    if (typeof normalized !== 'string' || !net.isIP(normalized)) fail();
    return { correo, ip: normalized, solicitudId: Buffer.from(solicitudId) };
  }
  function hashes(values) {
    return ['correo', 'ip'].flatMap((scope) => required.map((version) => ({
      scope, version,
      hash: crypto.createHmac('sha256', keys.get(version)).update(`basicmarket:rf01:${scope}\0`, 'utf8')
        .update(values[scope], 'utf8').digest()
    })));
  }
  async function execute(tx, sql, params) {
    if (!tx || typeof tx.execute !== 'function') fail();
    const result = await tx.execute(sql, params);
    if (!Array.isArray(result) || result.length < 1) fail();
    return result[0];
  }
  async function clock(tx) {
    const rows = await execute(tx, SQL.utcNow, []);
    if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] ||
        !(rows[0].ahora_utc instanceof Date) || !Number.isFinite(rows[0].ahora_utc.getTime())) fail();
    return new Date(rows[0].ahora_utc.getTime());
  }
  async function locks(tx, entries) {
    // Orden total: correo, ip, versión numérica, HMAC; un HMAC por versión/ámbito.
    for (const entry of entries) {
      const args = [entry.scope, entry.version, entry.hash];
      await execute(tx, SQL.coordinate, args);
      const rows = await execute(tx, SQL.lock, args);
      if (!Array.isArray(rows) || rows.length !== 1 || rows[0].ambito !== entry.scope) fail();
    }
  }
  function changed(result, expected) {
    if (!result || result.affectedRows !== expected) fail();
  }
  async function protect(work) {
    try { return await work(); } catch (_) { throw new Error(GENERIC); }
  }

  return Object.freeze({
    // Las operaciones se ejecutan DENTRO de una transacción del caller. Un error
    // obliga a rollback; nunca capturarlo dentro del callback y luego confirmar.
    async reserve(tx, raw) {
      return protect(async () => {
        const values = input(raw);
        const entries = hashes(values);
        await locks(tx, entries);
        const at = await clock(tx);
        const from = new Date(at.getTime() - WINDOW_MS);
        const expiry = new Date(at.getTime() + TTL_MS);
        const seen = { correo: new Set(), ip: new Set() };
        for (const entry of entries) {
          const rows = await execute(tx, SQL.relevant,
            [entry.scope, entry.version, entry.hash, from, at, at, at]);
          if (!Array.isArray(rows)) fail();
          for (const row of rows) {
            if (!row || !Buffer.isBuffer(row.solicitud_id) || row.solicitud_id.length !== 16) fail();
            seen[entry.scope].add(row.solicitud_id.toString('hex'));
          }
        }
        if (seen.correo.size >= 5 || seen.ip.size >= 30) return { allowed: false };
        for (const entry of entries.filter((item) => item.version === writeVersion)) {
          const result = await execute(tx, SQL.insert,
            [values.solicitudId, entry.scope, entry.version, entry.hash, at, expiry]);
          changed(result, 1);
        }
        const finishedAt = (await clock(tx)).getTime();
        if (finishedAt < at.getTime() || finishedAt >= expiry.getTime()) fail();
        return { allowed: true, expiresAt: expiry };
      });
    },

    async confirm(tx, raw, outcome) {
      return protect(async () => {
        if (outcome !== 'exito' && outcome !== 'fallido') fail();
        const values = input(raw);
        const entries = hashes(values);
        await locks(tx, entries);
        const written = entries.filter((item) => item.version === writeVersion);
        const intervals = [];
        for (const entry of written) {
          const rows = await execute(tx, SQL.lockAttempt,
            [values.solicitudId, entry.scope, entry.version, entry.hash]);
          if (!Array.isArray(rows) || rows.length !== 1 || !(rows[0].reservada_en instanceof Date) ||
              !(rows[0].vence_en instanceof Date)) fail();
          const start = rows[0].reservada_en.getTime();
          const end = rows[0].vence_en.getTime();
          if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > TTL_MS) fail();
          intervals.push({ start, end });
        }
        const at = await clock(tx);
        if (intervals.some(({ start, end }) => at.getTime() < start || at.getTime() >= end)) fail();
        // Se exige una única versión de escritura: cambios de versión entre reserva
        // y confirmación deben esperar a que terminen las reservas en vuelo.
        for (const entry of written) {
          const result = await execute(tx, SQL.finish,
            [outcome, values.solicitudId, entry.scope, entry.version, entry.hash]);
          changed(result, 1);
        }
        const finishedAt = (await clock(tx)).getTime();
        if (finishedAt < at.getTime() || intervals.some(({ end }) => finishedAt >= end)) fail();
        return { confirmed: true };
      });
    }
  });
}

module.exports = { createTransactionalAttempts, SQL };
