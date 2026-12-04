'use strict';

function readPort(env, name, fallback) {
  const value = env[name] === undefined ? String(fallback) : env[name];
  if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
    throw new Error(`${name} debe ser un puerto entero entre 1 y 65535`);
  }
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} debe ser un puerto entero entre 1 y 65535`);
  }
  return port;
}

module.exports = { readPort };
