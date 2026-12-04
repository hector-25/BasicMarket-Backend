'use strict';

// Simulación aislada, sin transporte ni persistencia. No apta para despliegue.
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { validateRegistration } = require('./registration-preparation');

function createDevelopmentCodes({ accounts, now = Date.now, randomInt = crypto.randomInt } = {}) {
  if (process.env.NODE_ENV !== 'development' || !(accounts instanceof Map) ||
      typeof now !== 'function' || typeof randomInt !== 'function') throw new Error('Servicio no disponible');
  const key = crypto.randomBytes(32);
  const entries = new Map();
  const busy = new Set();
  const history = new Map();
  const generic = Object.freeze({ ok: true });
  function enabled() { if (process.env.NODE_ENV !== 'development') throw new Error('Servicio no disponible'); }
  function email(value) {
    if (typeof value !== 'string') return null;
    const v = value.trim().toLowerCase();
    return v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
  }
  function time() {
    const n = now();
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('Servicio no disponible');
    return n;
  }
  function digest(kind, mail, code) {
    return crypto.createHmac('sha256', key).update(`${kind}\0${mail}\0${code}`).digest();
  }
  function lock(k) { if (busy.has(k)) throw new Error('Servicio no disponible'); busy.add(k); }
  function type(kind) { return kind === 'verification' || kind === 'recovery'; }

  async function request(kind, address) {
    enabled();
    const mail = email(address);
    if (!type(kind) || !mail) throw new Error('Datos inválidos');
    const k = `${kind}\0${mail}`;
    lock(mail);
    try {
      const at = time();
      const previous = history.get(k) || [];
      if (previous.some((t) => t > at)) throw new Error('Servicio no disponible');
      const recent = previous.filter((t) => at - t < 3600000);
      // Igual respuesta si no existe, está limitado o no corresponde el estado.
      if (recent.length >= 5 || (recent.length && at - recent[recent.length - 1] < 60000)) return generic;
      if (!history.has(k) && history.size >= 10000) throw new Error('Servicio no disponible');
      const n = randomInt(0, 1000000);
      if (!Number.isInteger(n) || n < 0 || n >= 1000000) throw new Error('Servicio no disponible');
      const code = String(n).padStart(6, '0');
      history.set(k, [...recent, at]);
      const account = accounts.get(mail);
      if (account && (kind !== 'verification' || account.verified === false)) {
        entries.set(k, { digest: digest(kind, mail, code), created: at, attempts: 0 });
      } else entries.delete(k);
      // No hay adaptador de envío, consola, respuesta ni acceso al código.
      return generic;
    } finally { busy.delete(mail); }
  }

  async function confirm(kind, address, code, password) {
    enabled();
    const mail = email(address);
    if (!type(kind) || !mail || typeof code !== 'string' || !/^\d{6}$/.test(code)) return { ok: false };
    if (kind === 'recovery' && !validateRegistration({ nombre: 'x', apellido: 'x', telefono: 'x', correo: mail, contrasena: password })) return { ok: false };
    const k = `${kind}\0${mail}`;
    lock(mail);
    try {
      const at = time();
      const entry = entries.get(k);
      const account = accounts.get(mail);
      if (!entry || !account || entry.created > at || at - entry.created >= 900000 || entry.attempts >= 5) return { ok: false };
      if (!crypto.timingSafeEqual(entry.digest, digest(kind, mail, code))) {
        entry.attempts += 1;
        return { ok: false };
      }
      if (kind === 'verification') {
        if (account.verified !== false) return { ok: false };
        account.verified = true;
      } else {
        // El hash se calcula antes de modificar estado; el objeto es solo memoria simulada.
        if (!Number.isSafeInteger(account.sessionVersion) || account.sessionVersion < 0 ||
            account.sessionVersion >= Number.MAX_SAFE_INTEGER) throw new Error('Servicio no disponible');
        const hash = await bcrypt.hash(password, 12);
        enabled();
        if (time() - entry.created >= 900000 || time() < entry.created) return { ok: false };
        account.hash = hash;
        account.sessionVersion += 1;
        entries.delete(`recovery\0${mail}`);
      }
      entries.delete(k);
      return { ok: true };
    } finally { busy.delete(mail); }
  }
  return Object.freeze({ request, confirm });
}

module.exports = { createDevelopmentCodes };
