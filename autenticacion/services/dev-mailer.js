'use strict';

const fs = require('fs');
const path = require('path');

// Correo simulado exclusivo de desarrollo. No envía mensajes reales y no
// escribe el código en la consola ni en la respuesta HTTP: lo deja en un
// archivo local ignorado por git para que el operador lo lea.
function createDevMailer({ env = {}, fileSystem = fs, pathModule = path, now = () => new Date() } = {}) {
  const outbox = env.NODE_ENV === 'development' && typeof env.AUTH_DEV_EMAIL_OUTBOX === 'string'
    ? env.AUTH_DEV_EMAIL_OUTBOX.trim() : '';
  const enabled = Boolean(outbox) && typeof fileSystem.appendFileSync === 'function';

  return {
    available: enabled,
    async send({ to, subject, code, kind }) {
      if (!enabled) throw new Error('Correo no disponible');
      if (typeof to !== 'string' || !to || typeof code !== 'string' || !code) throw new Error('Correo no disponible');
      const target = pathModule.resolve(outbox);
      const line = JSON.stringify({
        at: now().toISOString(), to, subject: String(subject || '').slice(0, 120),
        kind: String(kind || 'verificacion'), code
      });
      fileSystem.mkdirSync(pathModule.dirname(target), { recursive: true, mode: 0o700 });
      fileSystem.appendFileSync(target, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
    }
  };
}

module.exports = { createDevMailer };
