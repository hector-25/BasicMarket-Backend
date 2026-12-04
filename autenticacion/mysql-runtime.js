'use strict';

const net = require('net');
const { createMysqlTransactionManager } = require('./repositories/mysql-physical-driver');
const { createAuthRuntime } = require('./runtime');

// Constructor explícito; server.js lo usa exclusivamente en modo local de desarrollo.
// El caller debe suministrar una IP ya autenticada en la frontera de red.
function createMysqlAuthRuntime(env, { connect, canonicalizeIp } = {}) {
  if (!env || env.AUTH_RF01_ENABLED !== 'true') return null;
  if (typeof canonicalizeIp !== 'function') throw new Error('IP confiable no configurada');
  const manager = createMysqlTransactionManager({ env, connect });
  return createAuthRuntime(env, {
    transactionManager: manager,
    canonicalizeIp(ip) {
      if (!net.isIP(ip)) throw new Error('IP inválida');
      const result = canonicalizeIp(ip);
      if (!net.isIP(result)) throw new Error('IP inválida');
      return result;
    }
  });
}

module.exports = { createMysqlAuthRuntime };
