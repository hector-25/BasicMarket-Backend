'use strict';

const crypto = require('crypto');
const { createTransactionalAttempts } = require('../repositories/attempts-transactional');
const { createVerifiedSessionTransaction } = require('../repositories/verified-session-transactional');
const { createTransactionalRotation } = require('../repositories/rotation-transactional');
const { createTransactionalLogin } = require('./transactional-login');
const { isSessionAccessToken } = require('./access-token');
const { diagnostic } = require('../diagnostic');

// Composición por inyección, no conectada a HTTP. El manager debe proporcionar
// conexiones exclusivas UTC; una identidad de fábrica no demuestra ese contrato.
function createTransactionalRuntime({ manager, attemptsKey, passwordVerifier, tokens, sessions,
  canonicalizeIp, now = Date.now, randomBytes = crypto.randomBytes, permitirClienteNoVerificado = false } = {}) {
  if (!manager || typeof manager.run !== 'function' || !isSessionAccessToken(tokens) ||
      !sessions || typeof sessions.revokeSession !== 'function' || typeof now !== 'function') {
    throw new Error('Composición no disponible');
  }
  const attempts = createTransactionalAttempts({
    versions: [{ version: 1, key: attemptsKey }], requiredVersions: [1], writeVersion: 1, canonicalizeIp
  });
  const verifiedSession = createVerifiedSessionTransaction({ attempts, permitirClienteNoVerificado });
  const login = createTransactionalLogin({ manager, attempts, verifiedSession, passwordVerifier, randomBytes, permitirClienteNoVerificado });
  const rotation = createTransactionalRotation({ manager, randomBytes, permitirClienteNoVerificado });

  return Object.freeze({
    rotation,
    async login(body, context) {
      const result = await login(body, context);
      if (result.status !== 200) return result;
      const value = result.body;
      try {
        if (!value || !/^[0-9a-f]{32}$/.test(value.sessionId) ||
            !/^[1-9][0-9]{0,19}$/.test(value.userId) ||
            !['administrador', 'cajero', 'cliente', 'repartidor'].includes(value.role) ||
            !/^[A-Za-z0-9_-]{43}$/.test(value.renewal) ||
            !(value.expiresAt instanceof Date) || !Number.isFinite(value.expiresAt.getTime()) ||
            !Number.isSafeInteger(now()) || value.expiresAt.getTime() <= now() ||
            value.expiresAt.getTime() - now() > 8 * 60 * 60 * 1000) throw new Error();
        const token = tokens.signForSession(value.userId, value.sessionId, value.expiresAt);
        return { status: 200, body: { token, refreshToken: value.renewal,
          sessionId: value.sessionId, expiresAt: value.expiresAt,
          user: { id: value.userId, rol: value.role } } };
      } catch (error) {
        diagnostic('login_emision_token', error);
        if (value && /^[0-9a-f]{32}$/.test(value.sessionId)) {
          try { await sessions.revokeSession(value.sessionId); } catch (_) { /* resultado incierto */ }
        }
        return { status: 503, body: { error: 'Servicio no disponible' } };
      }
    }
  });
}

module.exports = { createTransactionalRuntime };
