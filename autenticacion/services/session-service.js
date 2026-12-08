'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { SESSION_MAX_MS } = require('../config/security');

const ROLES = Object.freeze(['administrador', 'cajero', 'cliente', 'repartidor']);
const USER_ID = /^[1-9][0-9]{0,19}$/;
const SID = /^[0-9a-f]{32}$/;
const GENERIC = 'Sesión no disponible';

// Servicio de sesión del MVP. A diferencia del `session-manager` histórico,
// el JWT se firma con la expiración real de la sesión y se verifica contra ella.
function createSessionService({ sessions, tokens, rotation, now = () => new Date(),
  permitirClienteNoVerificado = false } = {}) {
  const required = ['createSession', 'findActiveSession', 'revokeSession', 'issueRenewal', 'consumeRenewal'];
  if (!sessions || required.some((name) => typeof sessions[name] !== 'function') ||
      !tokens || typeof tokens.signForSession !== 'function' || typeof tokens.verifyForSession !== 'function' ||
      typeof now !== 'function') throw new Error(GENERIC);

  function validUser(user) {
    return user && USER_ID.test(String(user.id)) && ROLES.includes(user.rol) &&
      user.habilitado === true && (user.verificado === true ||
        (permitirClienteNoVerificado === true && user.rol === 'cliente' && user.verificado === false));
  }

  function sidFrom(token) {
    if (typeof token !== 'string' || !token || token.length > 4096) return null;
    const claims = jwt.decode(token);
    if (!claims || typeof claims !== 'object' || typeof claims.sid !== 'string' ||
        !SID.test(claims.sid) || typeof claims.sub !== 'string' || !USER_ID.test(claims.sub)) return null;
    return claims;
  }

  async function revokeQuietly(sessionId) {
    try { await sessions.revokeSession(sessionId); } catch (_) { /* fail-closed */ }
  }

  return {
    async issue(user) {
      if (!validUser(user)) throw new Error(GENERIC);
      const id = String(user.id);
      const session = await sessions.createSession({ usuarioId: id, ttlMs: SESSION_MAX_MS });
      try {
        const renewal = await sessions.issueRenewal({ sessionId: session.sessionId });
        if (!renewal || typeof renewal.secret !== 'string') throw new Error(GENERIC);
        const token = tokens.signForSession(id, session.sessionId, session.expiraEn);
        return {
          token, refreshToken: renewal.secret, sessionId: session.sessionId,
          expiresAt: session.expiraEn, refreshExpiresAt: renewal.expiraEn,
          user: { id, rol: user.rol }
        };
      } catch (_) {
        await revokeQuietly(session.sessionId);
        throw new Error(GENERIC);
      }
    },

    async renew(refreshToken) {
      let rotatedSessionId;
      try {
        // La implementación anterior consumía e insertaba en transacciones distintas.
        // Sin rotación transaccional inyectada, nunca emitir una nueva credencial.
        if (!rotation || typeof rotation.rotate !== 'function') return { ok: false };
        const rotated = await rotation.rotate(refreshToken);
        if (!rotated || rotated.ok !== true || typeof rotated.sessionId !== 'string') return { ok: false };
        rotatedSessionId = rotated.sessionId;
        const active = await sessions.findActiveSession(rotated.sessionId);
        if (!active || !validUser(active.user)) {
          await revokeQuietly(rotated.sessionId);
          return { ok: false };
        }
        if (String(active.user.id) !== rotated.userId || active.user.rol !== rotated.role ||
            !(active.expiraEn instanceof Date) || active.expiraEn.getTime() <= now().getTime() ||
            !(rotated.expiresAt instanceof Date) || active.expiraEn.getTime() !== rotated.expiresAt.getTime() ||
            typeof rotated.renewal !== 'string') {
          await revokeQuietly(rotated.sessionId);
          return { ok: false };
        }
        const token = tokens.signForSession(String(active.user.id), rotated.sessionId, active.expiraEn);
        return {
          ok: true, token, refreshToken: rotated.renewal, sessionId: rotated.sessionId,
          expiresAt: active.expiraEn, user: { id: String(active.user.id), rol: active.user.rol }
        };
      } catch (_) {
        if (rotatedSessionId) await revokeQuietly(rotatedSessionId);
        return { ok: false };
      }
    },

    async check(token) {
      try {
        const claims = sidFrom(token);
        if (!claims) return null;
        const active = await sessions.findActiveSession(claims.sid);
        if (!active || !validUser(active.user)) return null;
        if (String(active.user.id) !== claims.sub) return null;
        // Verificación criptográfica final, ligada a la expiración real de la sesión.
        tokens.verifyForSession(token, active.expiraEn);
        return {
          sessionId: claims.sid,
          expiresAt: active.expiraEn,
          user: { id: String(active.user.id), rol: active.user.rol }
        };
      } catch (_) {
        return null;
      }
    },

    async revoke(token) {
      try {
        const active = await this.check(token);
        if (!active) return { ok: false };
        await sessions.revokeSession(active.sessionId);
        return { ok: true };
      } catch (_) {
        return { ok: false };
      }
    }
  };
}

module.exports = { createSessionService, ROLES };
