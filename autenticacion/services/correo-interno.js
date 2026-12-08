'use strict';

const { createServiceAuth } = require('../../interno/servicio');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[0-9]{6}$/;
const TIPOS = Object.freeze(['verificacion', 'recuperacion']);

// Cliente interno de Autenticación hacia Notificaciones, a través del Gateway.
// Solo transporta el destinatario, el tipo cerrado y el código de seis dígitos:
// nunca asunto ni cuerpo libre. El código no se registra en logs.
function createCorreoInterno({ gatewayPort = 4000, key, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      typeof fetchImpl !== 'function') throw new Error('Correo no disponible');
  const serviceAuth = createServiceAuth({ key, service: 'auth' });

  return Object.freeze({
    available: true,
    async send({ to, code, kind } = {}) {
      if (typeof to !== 'string' || !EMAIL.test(to) ||
          typeof code !== 'string' || !CODE.test(code) ||
          !TIPOS.includes(kind)) throw new Error('Correo no disponible');
      const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/interno/notificaciones/correo-auth`, {
        method: 'POST',
        headers: { 'x-service-token': serviceAuth.token(), 'content-type': 'application/json' },
        body: JSON.stringify({ correo: to, tipo: kind, codigo: code }),
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      }).catch(() => {
        // Frontera ambigua: no se sabe si el correo salió. El código se deja
        // vencer en lugar de invalidarlo, porque nadie lo recibió con certeza.
        const error = new Error('Correo no disponible');
        error.definitivo = false;
        throw error;
      });
      if (response.status !== 202) {
        // Notificaciones rechazó el envío de forma definitiva.
        const error = new Error('Correo no disponible');
        error.definitivo = true;
        throw error;
      }
      return { enviado: true };
    }
  });
}

module.exports = { createCorreoInterno };
