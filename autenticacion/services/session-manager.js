'use strict';

const { SESSION_MAX_MS } = require('../config/security');

const ROLES = Object.freeze(['administrador', 'cajero']);
const USER_ID = /^[1-9][0-9]{0,19}$/;
const GENERIC = 'Sesión no disponible';

// LEGACY: solo pruebas aisladas; issue/renew no son atómicos y no son aptos
// para composición de autenticación real ni sustituyen rotación transaccional.
function createSessionManager({ sessions, tokens, now = () => new Date(), maxSessionMs = SESSION_MAX_MS } = {}) {
  const methods = ['createSession', 'findActiveSession', 'revokeSession', 'issueRenewal', 'consumeRenewal'];
  if (!sessions || methods.some((name) => typeof sessions[name] !== 'function') ||
      !tokens || typeof tokens.sign !== 'function' || typeof tokens.verify !== 'function' ||
      typeof now !== 'function' ||
      !Number.isInteger(maxSessionMs) || maxSessionMs <= 0 || maxSessionMs > SESSION_MAX_MS) {
    throw new Error(GENERIC);
  }

  function iso(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new Error(GENERIC);
    return value.toISOString();
  }

  // Revalidación independiente de la expiración absoluta con el reloj del servidor.
  function expired(value) {
    const at = now();
    const current = at instanceof Date ? at.getTime() : NaN;
    const limit = value instanceof Date ? value.getTime() : NaN;
    if (!Number.isInteger(current) || !Number.isInteger(limit)) throw new Error(GENERIC);
    return limit <= current;
  }

  async function safeRevoke(sessionId) {
    try { await sessions.revokeSession(sessionId); } catch (_) { /* fail-closed */ }
  }

  // Caso de uso de login: crea sesión, renueva y firma el token de acceso.
  // Si algo falla después de crear la sesión, se revoca antes de rechazar.
  async function issue(user) {
    const id = user && user.id !== undefined && user.id !== null ? String(user.id) : '';
    if (!USER_ID.test(id) || !ROLES.includes(user.rol)) throw new Error(GENERIC);
    const session = await sessions.createSession({ usuarioId: id, ttlMs: maxSessionMs });
    if (!session || typeof session.sessionId !== 'string') throw new Error(GENERIC);
    try {
      const renewal = await sessions.issueRenewal({ sessionId: session.sessionId });
      if (!renewal || typeof renewal.secret !== 'string') throw new Error(GENERIC);
      const token = tokens.sign(id, session.sessionId);
      if (typeof token !== 'string' || !token) throw new Error(GENERIC);
      return {
        token,
        refreshToken: renewal.secret,
        sessionId: session.sessionId,
        expiresAt: iso(session.expiraEn),
        refreshExpiresAt: iso(renewal.expiraEn)
      };
    } catch (_) {
      await safeRevoke(session.sessionId);
      throw new Error(GENERIC);
    }
  }

  // Rotación: consume la renovación, valida el estado en servidor y emite un token nuevo.
  // Cualquier fallo devuelve rechazo genérico y nunca concede acceso.
  async function renew(refreshToken) {
    try {
      const consumed = await sessions.consumeRenewal({ token: refreshToken });
      if (!consumed || consumed.ok !== true || typeof consumed.sessionId !== 'string') return { ok: false };
      const active = await sessions.findActiveSession(consumed.sessionId);
      if (!active || !active.user || active.user.habilitado !== true ||
          active.user.verificado !== true || !ROLES.includes(active.user.rol) ||
          expired(active.expiraEn)) {
        await safeRevoke(consumed.sessionId);
        return { ok: false };
      }
      let renewal;
      try {
        renewal = await sessions.issueRenewal({ sessionId: consumed.sessionId });
      } catch (_) {
        await safeRevoke(consumed.sessionId);
        return { ok: false };
      }
      if (!renewal || typeof renewal.secret !== 'string') {
        await safeRevoke(consumed.sessionId);
        return { ok: false };
      }
      const token = tokens.sign(String(active.user.id), consumed.sessionId);
      if (typeof token !== 'string' || !token) {
        await safeRevoke(consumed.sessionId);
        return { ok: false };
      }
      return {
        ok: true,
        token,
        refreshToken: renewal.secret,
        sessionId: consumed.sessionId,
        expiresAt: iso(active.expiraEn),
        refreshExpiresAt: iso(renewal.expiraEn)
      };
    } catch (_) {
      return { ok: false };
    }
  }

  // Logout / revocación inmediata. Idempotente; fail-closed ante error de persistencia.
  async function revoke(sessionId) {
    try {
      await sessions.revokeSession(sessionId);
      return { ok: true };
    } catch (_) {
      return { ok: false };
    }
  }

  // Valida el JWT y después el estado real de sesión, usuario y rol en el servidor.
  // El sid por sí solo no autoriza: siempre se consulta la sesión vigente.
  async function check(accessToken, { roles } = {}) {
    try {
      if (typeof accessToken !== 'string' || !accessToken) return { ok: false };
      const claims = tokens.verify(accessToken);
      if (!claims || typeof claims.sub !== 'string' || typeof claims.sid !== 'string') return { ok: false };
      const active = await sessions.findActiveSession(claims.sid);
      if (!active || !active.user) return { ok: false };
      if (String(active.user.id) !== claims.sub) return { ok: false };
      if (active.user.habilitado !== true || active.user.verificado !== true) return { ok: false };
      if (expired(active.expiraEn)) return { ok: false };
      // Sin lista explícita se exige igualmente un rol autorizado de RF-01.
      const allowed = roles === undefined ? ROLES : roles;
      if (!Array.isArray(allowed) || !allowed.includes(active.user.rol)) return { ok: false };
      return { ok: true, sessionId: active.sessionId, user: active.user };
    } catch (_) {
      return { ok: false };
    }
  }

  return {
    issue,
    renew,
    revoke,
    logout: revoke,
    check,
    authorize: check,
    roles: ROLES
  };
}

module.exports = { createSessionManager, ROLES };
