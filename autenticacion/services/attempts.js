'use strict';

const {
  LOGIN_WINDOW_MS,
  LOGIN_MAX_ATTEMPTS_PER_EMAIL,
  LOGIN_MAX_ATTEMPTS_PER_IP
} = require('../config/security');

const GENERIC = 'Control no disponible';

// Puerto por defecto: sin store aprobado toda operación rechaza (fail-closed).
const unavailableStore = Object.freeze({
  check: async () => { throw new Error(GENERIC); },
  record: async () => { throw new Error(GENERIC); },
  success: async () => { throw new Error(GENERIC); }
});

function emailKey(correo) {
  return `email:${correo}`;
}

function ipKey(ip) {
  return `ip:${ip}`;
}

// Contrato del store (inyectado, nunca lee .env ni abre conexiones):
//   check(key, { from, to }) -> Promise<entero >= 0>  (registros dentro de la ventana)
//   record(key, at)          -> Promise<void>          (at en milisegundos)
//   success(key)             -> Promise<void>          (limpia el contador de esa clave)
function createAttempts({ store, now = () => new Date(), windowMs = LOGIN_WINDOW_MS,
  maxPerEmail = LOGIN_MAX_ATTEMPTS_PER_EMAIL, maxPerIp = LOGIN_MAX_ATTEMPTS_PER_IP } = {}) {
  const backend = store === undefined ? unavailableStore : store;
  if (!backend || typeof backend.check !== 'function' || typeof backend.record !== 'function' ||
      typeof backend.success !== 'function' || typeof now !== 'function' ||
      !Number.isInteger(windowMs) || windowMs <= 0 ||
      !Number.isInteger(maxPerEmail) || maxPerEmail <= 0 ||
      !Number.isInteger(maxPerIp) || maxPerIp <= 0) {
    throw new Error(GENERIC);
  }

  function clock() {
    const value = now();
    const at = value instanceof Date ? value.getTime() : NaN;
    if (!Number.isInteger(at)) throw new Error(GENERIC);
    return at;
  }

  function key(value, kind) {
    if (typeof value !== 'string' || !value || value.length > 320) throw new Error(GENERIC);
    return kind(value);
  }

  async function count(target, from, to) {
    const value = await backend.check(target, { from, to });
    if (!Number.isInteger(value) || value < 0) throw new Error(GENERIC);
    return value;
  }

  return {
    async check({ correo, ip } = {}) {
      const to = clock();
      const from = to - windowMs;
      if (await count(key(correo, emailKey), from, to) >= maxPerEmail) return { allowed: false };
      if (typeof ip === 'string' && ip) {
        if (await count(key(ip, ipKey), from, to) >= maxPerIp) return { allowed: false };
      }
      return { allowed: true };
    },

    async record({ correo, ip } = {}) {
      const at = clock();
      await backend.record(key(correo, emailKey), at);
      if (typeof ip === 'string' && ip) await backend.record(key(ip, ipKey), at);
    },

    // Un acceso correcto limpia el contador del correo; el de la IP solo expira por ventana.
    async success({ correo } = {}) {
      await backend.success(key(correo, emailKey));
    }
  };
}

// Solo pruebas o desarrollo de un único proceso. No aprobado para producción:
// no persiste entre reinicios ni coordina varias instancias.
function createInMemoryAttemptsStore() {
  const entries = new Map();
  function prune(target, from, to) {
    const kept = (entries.get(target) || []).filter((at) => at > from && at <= to);
    if (kept.length) entries.set(target, kept); else entries.delete(target);
    return kept;
  }
  return {
    async check(target, { from, to } = {}) {
      if (!Number.isInteger(from) || !Number.isInteger(to) || from >= to) throw new Error(GENERIC);
      return prune(target, from, to).length;
    },
    async record(target, at) {
      if (!Number.isInteger(at)) throw new Error(GENERIC);
      const list = entries.get(target) || [];
      list.push(at);
      entries.set(target, list);
    },
    async success(target) {
      entries.delete(target);
    }
  };
}

module.exports = {
  createAttempts,
  createInMemoryAttemptsStore,
  unavailableStore,
  emailKey,
  ipKey
};
