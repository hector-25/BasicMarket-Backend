'use strict';

const { isTransactionalLogin } = require('./transactional-login');
const { isSessionAccessToken } = require('./access-token');
const { validate, INVALID, UNAVAILABLE } = require('./login');

// Composición experimental no montada. La procedencia de fábrica no acredita
// conexión, permisos, reloj ni transacciones; revocar también puede fallar.
function createIsolatedLoginFlow({ login, tokens, revoke, now } = {}) {
  if (!isTransactionalLogin(login) || !isSessionAccessToken(tokens) ||
      typeof revoke !== 'function' || typeof now !== 'function') throw new Error('Composición no disponible');
  return async (body, context) => {
    const input = validate(body);
    if (!input) return { status: 400, body: INVALID };
    let sessionId;
    try {
      const result = await login(input, context);
      if (!result || ![200, 400, 401, 503].includes(result.status)) throw new Error();
      if (result.status !== 200) {
        return { status: result.status, body: result.status === 400 ? INVALID :
          result.status === 401 ? { error: 'Credenciales inválidas' } : UNAVAILABLE };
      }
      const value = result.body;
      if (!value || typeof value.sessionId !== 'string' || !/^[0-9a-f]{32}$/.test(value.sessionId)) throw new Error();
      sessionId = value.sessionId;
      const current = now();
      if (typeof value.userId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(value.userId) ||
          !['administrador', 'cajero'].includes(value.role) ||
          typeof value.renewal !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value.renewal) ||
          !(value.expiresAt instanceof Date) || !Number.isFinite(value.expiresAt.getTime()) ||
          !Number.isSafeInteger(current) || value.expiresAt.getTime() <= current ||
          value.expiresAt.getTime() - current > 8 * 60 * 60 * 1000) throw new Error();
      const access = tokens.signForSession(value.userId, sessionId, value.expiresAt);
      if (typeof access !== 'string' || !access) throw new Error();
      return { status: 200, body: { access, renewal: value.renewal, role: value.role,
        expiresAt: value.expiresAt.toISOString() } };
    } catch (_) {
      if (sessionId) { try { await revoke(sessionId); } catch (_) { /* resultado incierto */ } }
      return { status: 503, body: UNAVAILABLE };
    }
  };
}

module.exports = { createIsolatedLoginFlow };
