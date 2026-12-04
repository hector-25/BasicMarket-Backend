'use strict';

const { isTransactionalLogin } = require('./transactional-login');
const { isTransactionalRotation } = require('../repositories/rotation-transactional');
const { isSessionAccessToken } = require('./access-token');

// Barrera aislada y deliberadamente inoperativa; no conectar al endpoint real.
// La identidad solo verifica procedencia de fábrica, no atomicidad efectiva ni
// confiabilidad de las dependencias; no es frontera contra código malicioso.
function createAuthComposition(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Reflect.ownKeys(options).length !== 3 || !Object.hasOwn(options, 'login') ||
      !Object.hasOwn(options, 'rotation') || !Object.hasOwn(options, 'tokens') ||
      !isTransactionalLogin(options.login) || !isTransactionalRotation(options.rotation) ||
      !isSessionAccessToken(options.tokens)) throw new Error('Composición no disponible');
  // Nunca exponer ni invocar las dependencias hasta una habilitación revisada.
  return Object.freeze({
    async login() { return { status: 503, body: { error: 'Servicio no disponible' } }; },
    async renew() { return { ok: false }; }
  });
}

module.exports = { createAuthComposition };
