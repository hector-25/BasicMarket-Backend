'use strict';

const crypto = require('crypto');

const GENERIC = 'Código no disponible';
const CODE = /^[0-9]{6}$/;

function hmac(key, kind, correo, value) {
  if (!Buffer.isBuffer(key) || key.length < 32) throw new Error(GENERIC);
  return crypto.createHmac('sha256', key).update(`${kind}:${correo}:${value}`, 'utf8').digest();
}

function createCodeTokens({ key, version = 1, randomInt = crypto.randomInt } = {}) {
  if (!Buffer.isBuffer(key) || key.length < 32 || !Number.isInteger(version) || version < 1) {
    throw new Error(GENERIC);
  }

  // Ambos códigos son de seis dígitos, pero se derivan con propósitos distintos
  // (`email` y `recovery`) para que un código de verificación no sirva para
  // restablecer una contraseña ni al revés.
  function code() {
    const value = randomInt(0, 1000000).toString().padStart(6, '0');
    if (!CODE.test(value)) throw new Error(GENERIC);
    return value;
  }

  return {
    version,
    emailCode: code,
    recoveryCode: code,
    emailHash(correo, code) {
      if (typeof correo !== 'string' || !correo || typeof code !== 'string') throw new Error(GENERIC);
      return hmac(key, 'email', correo, code);
    },
    recoveryHash(correo, secret) {
      if (typeof correo !== 'string' || !correo || typeof secret !== 'string' || !secret) throw new Error(GENERIC);
      return hmac(key, 'recovery', correo, secret);
    }
  };
}

module.exports = { createCodeTokens, CODE };
