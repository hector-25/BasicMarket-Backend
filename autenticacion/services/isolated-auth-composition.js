'use strict';

// Ensamblaje experimental por inyección: no abre conexiones al construirse ni
// certifica que el driver sea físico, limpio, exclusivo o esté en UTC. No se
// conecta a app.js ni expone los servicios capaces de producir credenciales.
const { createExclusivePhysicalProvider } = require('../repositories/exclusive-physical-provider');
const { createTransactionManager } = require('../repositories/transaction-manager');
const { createTransactionalAttempts } = require('../repositories/attempts-transactional');
const { createVerifiedSessionTransaction } = require('../repositories/verified-session-transactional');
const { createTransactionalRotation } = require('../repositories/rotation-transactional');
const { createTransactionalLogin } = require('./transactional-login');
const { createPasswordVerifier } = require('./password-verifier');
const { createAuthComposition } = require('./auth-composition');
const { isSessionAccessToken } = require('./access-token');

function createIsolatedAuthComposition({ driver, timeoutMs, versions, requiredVersions,
  writeVersion, canonicalizeIp, dummyHash, now, randomBytes, tokens } = {}) {
  try {
    if (!isSessionAccessToken(tokens)) throw new Error();
    const provider = createExclusivePhysicalProvider({ driver, timeoutMs });
    const manager = createTransactionManager({ provider, timeoutMs });
    const attempts = createTransactionalAttempts({ versions, requiredVersions, writeVersion, canonicalizeIp });
    const verifiedSession = createVerifiedSessionTransaction({ attempts });
    const passwordVerifier = createPasswordVerifier({ dummyHash });
    const login = createTransactionalLogin({ manager, attempts, verifiedSession, passwordVerifier, now, randomBytes });
    const rotation = createTransactionalRotation({ manager, now, randomBytes });
    // La barrera nunca invoca ni devuelve login/rotation; no hay selector de activación.
    return createAuthComposition({ login, rotation, tokens });
  } catch (_) { throw new Error('Composición no disponible'); }
}

module.exports = { createIsolatedAuthComposition };
