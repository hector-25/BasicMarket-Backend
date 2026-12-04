'use strict';

const jwt = require('jsonwebtoken');

// Identidad local: identifica la fachada de esta fábrica, no garantiza que las
// dependencias, la clave o una futura composición sean confiables.
const sessionFacades = new WeakSet();

function createAccessToken({ key, issuer, audience, now = Date.now }) {
  if (!Buffer.isBuffer(key) || key.length < 32 || typeof issuer !== 'string' || !issuer.trim() ||
      typeof audience !== 'string' || !audience.trim() || typeof now !== 'function') throw new Error('Configuración no disponible');
  const secret = Buffer.from(key);
  function clock() {
    const ms = now();
    if (!Number.isSafeInteger(ms) || ms < 1000) throw new Error();
    const seconds = Math.floor(ms / 1000);
    if (!Number.isSafeInteger(seconds + 900)) throw new Error();
    return { ms, seconds };
  }
  function expiry(value) {
    if (!(value instanceof Date)) throw new Error();
    const ms = value.getTime();
    if (!Number.isSafeInteger(ms) || ms < 1000) throw new Error();
    return Math.floor(ms / 1000);
  }
  function verifyAt(token, seconds) {
    const claims = jwt.verify(token, secret, { algorithms: ['HS256'], issuer, audience, maxAge: '15m', clockTimestamp: seconds });
    if (!claims || typeof claims !== 'object' || typeof claims.sub !== 'string' || !claims.sub.trim() ||
        typeof claims.sid !== 'string' || !claims.sid.trim() ||
        !Number.isSafeInteger(claims.iat) || !Number.isSafeInteger(claims.exp) || claims.iat > seconds ||
        claims.exp <= claims.iat || claims.exp - claims.iat > 900 ||
        (claims.nbf !== undefined && !Number.isInteger(claims.nbf))) throw new Error();
    return claims;
  }
  return {
    sign(subject, sid) {
      if (typeof subject !== 'string' || !subject.trim() || typeof sid !== 'string' || !sid.trim()) throw new Error('Token no disponible');
      return jwt.sign({ sid }, secret, { algorithm: 'HS256', issuer, audience, subject, expiresIn: 900 });
    },
    // expiresAt debe proceder de una fuente confiable y nunca redondearse hacia arriba.
    signForSession(subject, sid, expiresAt) {
      try {
        if (typeof subject !== 'string' || !subject.trim() || typeof sid !== 'string' || !sid.trim()) throw new Error();
        const { seconds } = clock();
        const exp = Math.min(seconds + 900, expiry(expiresAt));
        if (exp <= seconds) throw new Error();
        return jwt.sign({ sid, iat: seconds, exp }, secret, { algorithm: 'HS256', issuer, audience, subject });
      } catch (_) { throw new Error('Token no disponible'); }
    },
    verify(token) {
      try {
        return verifyAt(token, clock().seconds);
      } catch (_) { throw new Error('Token inválido'); }
    },
    verifyForSession(token, expiresAt) {
      try {
        const { ms, seconds } = clock();
        const end = expiry(expiresAt);
        if (ms >= expiresAt.getTime()) throw new Error();
        const claims = verifyAt(token, seconds);
        if (claims.exp > end) throw new Error();
        return claims;
      } catch (_) { throw new Error('Token inválido'); }
    }
  };
}

function createSessionAccessToken(options) {
  const adapter = createAccessToken(options);
  // El adaptador completo queda privado; la fachada no ofrece sign/verify legacy.
  const facade = Object.freeze({
    signForSession: adapter.signForSession,
    verifyForSession: adapter.verifyForSession
  });
  sessionFacades.add(facade);
  return facade;
}

function isSessionAccessToken(value) {
  return value !== null && typeof value === 'object' && sessionFacades.has(value);
}

module.exports = { createAccessToken, createSessionAccessToken, isSessionAccessToken };
