'use strict';

const crypto = require('crypto');

const GENERIC = 'Código no disponible';
const CODE = /^[0-9]{6}$/;

function hmac(key, kind, correo, value) {
  if (!Buffer.isBuffer(key) || key.length < 32) throw new Error(GENERIC);
  return crypto.createHmac('sha256', key).update(`${kind}:${correo}:${value}`, 'utf8').digest();
}

function createCodeTokens({ key, version = 1, randomInt = crypto.randomInt, randomBytes = crypto.randomBytes } = {}) {
  if (!Buffer.isBuffer(key) || key.length < 32 || !Number.isInteger(version) || version < 1) {
    throw new Error(GENERIC);
  }

  return {
    version,
    emailCode() {
      const value = randomInt(0, 1000000).toString().padStart(6, '0');
      if (!CODE.test(value)) throw new Error(GENERIC);
      return value;
    },
    recoverySecret() {
      const value = randomBytes(32);
      if (!Buffer.isBuffer(value) || value.length !== 32) throw new Error(GENERIC);
      return value.toString('base64url');
    },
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
