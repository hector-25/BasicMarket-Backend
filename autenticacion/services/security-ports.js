'use strict';

// Sin persistencia, política de intentos ni autorización; nunca concede acceso.
function unavailable() { throw new Error('Servicio no disponible'); }
const unavailableSessions = Object.freeze({ issue: unavailable, renew: unavailable, revoke: unavailable, check: unavailable });
const unavailableAttempts = Object.freeze({ check: unavailable, record: unavailable });

module.exports = { unavailableSessions, unavailableAttempts };
