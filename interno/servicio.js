'use strict';

const crypto = require('node:crypto');

// Credencial interna de servicio, separada de las cookies de usuario. Solo se
// acepta un emisor conocido, una vigencia corta y una firma HMAC verificada en
// tiempo constante. Sin clave configurada, la construcción falla y los procesos
// que la consumen deben permanecer cerrados.
const SERVICE = /^[a-z][a-z0-9_-]{2,31}$/;
const NONCE = /^[0-9a-f]{32}$/;
const TOKEN = /^v1\.([a-z][a-z0-9_-]{2,31})\.([0-9]{13})\.([0-9a-f]{32})\.([0-9a-f]{64})$/;
const MIN_KEY = 32;

function createServiceAuth({ key, service = 'pedidos', windowMs = 60000, now = () => Date.now() } = {}) {
  if (typeof key !== 'string' || key.length < MIN_KEY || key.length > 512 || key !== key.trim() ||
      !SERVICE.test(service) || typeof now !== 'function' ||
      !Number.isInteger(windowMs) || windowMs < 1000 || windowMs > 300000) {
    throw new Error('Configuración interna inválida');
  }
  const sign = (payload) => crypto.createHmac('sha256', key).update(payload, 'utf8').digest();
  const seen = new Map();

  function token() {
    const timestamp = String(now());
    const nonce = crypto.randomBytes(16).toString('hex');
    const base = `v1.${service}.${timestamp}.${nonce}`;
    return `${base}.${sign(base).toString('hex')}`;
  }

  // `replay` se desactiva únicamente en el Gateway, que reenvía el token a
  // Catálogo con la misma firma; el destino final mantiene la caché de nonces.
  function valid(raw, { replay = true } = {}) {
    if (typeof raw !== 'string' || raw.length > 256) return false;
    const parts = TOKEN.exec(raw);
    if (!parts || parts[1] !== service) return false;
    const issued = Number(parts[2]);
    const current = now();
    if (!Number.isSafeInteger(issued) || Math.abs(current - issued) > windowMs) return false;
    // `slice(1,4)` = servicio, marca de tiempo y nonce, sin el prefijo `v1.`
    // ni la firma; es exactamente el cuerpo firmado por `token()`.
    const expected = sign(`${'v1'}.${parts.slice(1, 4).join('.')}`);
    const provided = Buffer.from(parts[4], 'hex');
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return false;
    if (!replay) return true;
    for (const [nonce, expiry] of seen) if (expiry <= current) seen.delete(nonce);
    if (seen.has(parts[3])) return false;
    // Una caché desmedida indica abuso: se rechaza en lugar de crecer sin límite.
    if (seen.size >= 5000) return false;
    seen.set(parts[3], issued + windowMs);
    return true;
  }

  function middleware(req, res, next) {
    if (!valid(req.get('x-service-token'))) return res.status(401).json({ error: 'No autorizado' });
    return next();
  }

  return Object.freeze({ token, valid, middleware });
}

module.exports = { createServiceAuth };
