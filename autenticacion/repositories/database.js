'use strict';

const fs = require('fs');
const net = require('net');

function configuration(env, readFile = fs.readFileSync) {
  const host = env.DB_HOST || '127.0.0.1';
  const port = env.DB_PORT || '3307';
  const user = env.DB_USER;
  if (!host.trim() || host !== host.trim() || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 ||
      !env.DB_NAME || !env.DB_NAME.trim() || !user || !user.trim() || user !== user.trim() ||
      user.toLowerCase() === 'root' || !env.DB_PASSWORD || !env.DB_PASSWORD.trim() ||
      !['true', 'false'].includes(env.DB_TLS)) throw new Error('Configuración no disponible');
  const options = { host, port: Number(port), database: env.DB_NAME, user, password: env.DB_PASSWORD,
    connectionLimit: 5, connectTimeout: 5000, waitForConnections: false };
  if (env.DB_TLS === 'false') {
    if (env.NODE_ENV !== 'development' || !['127.0.0.1', '::1', 'localhost'].includes(host)) throw new Error('Configuración no disponible');
  } else {
    // mysql2 3.24.6 no verifica explícitamente identidad cuando host es IP.
    if (net.isIP(host) || !env.DB_TLS_CA) throw new Error('Configuración no disponible');
    const ca = readFile(env.DB_TLS_CA);
    if (!ca.length) throw new Error('Configuración no disponible');
    options.ssl = { ca, rejectUnauthorized: true, verifyIdentity: true };
  }
  return options;
}

function createDatabase({ env = process.env, createPool, readFile } = {}) {
  let pool;
  let closed = false;
  let closePromise;
  const active = new Set();
  let pending = 0;
  function ready() {
    if (closed || pending >= 5) return Promise.reject(new Error('No disponible'));
    try {
      if (!pool) {
        const options = configuration(env, readFile);
        pool = (createPool || require('mysql2/promise').createPool)(options);
      }
    } catch (_) { return Promise.reject(new Error('No disponible')); }
    pending += 1;
    return new Promise((resolve, reject) => {
      let done = false;
      let connection;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        active.delete(cancel);
        if (connection) {
          try { if (ok) connection.release(); else connection.destroy(); } catch (_) { ok = false; }
        }
        if (ok) resolve(); else reject(new Error('No disponible'));
      };
      const cancel = () => finish(false);
      const timer = setTimeout(cancel, 5000);
      active.add(cancel);
      Promise.resolve().then(() => pool.getConnection()).then((acquired) => {
        pending -= 1;
        if (done || closed) { try { acquired.destroy(); } catch (_) {} return; }
        connection = acquired;
        return Promise.resolve().then(() => connection.execute('SELECT 1', [])).then(() => finish(true), cancel);
      }, () => { pending -= 1; cancel(); }).catch(cancel);
    });
  }
  function close() {
    if (closePromise) return closePromise;
    closed = true;
    for (const cancel of [...active]) cancel();
    closePromise = pool ? Promise.resolve().then(() => pool.end()).catch(() => { throw new Error('No disponible'); }) : Promise.resolve();
    return closePromise;
  }
  return { ready, close };
}

module.exports = { configuration, createDatabase };
