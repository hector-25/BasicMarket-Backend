'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

// Adaptador local de prueba. No abre conexiones de correo ni WhatsApp y no
// envía nada a terceros: escribe una línea JSON en un archivo de desarrollo
// ignorado por git y marca el resultado como simulado.
function createOutboxLocal({ file } = {}) {
  if (typeof file !== 'string' || !file.trim() || file.length > 500) throw new Error('Configuración inválida');
  const destino = path.resolve(file);
  let queue = Promise.resolve();
  return Object.freeze({
    async enviar({ canal, destinatarioId, asunto, mensaje, evento, pedidoId }) {
      if (!['email', 'whatsapp'].includes(canal) ||
          typeof destinatarioId !== 'string' || typeof asunto !== 'string' || typeof mensaje !== 'string' ||
          typeof evento !== 'string' || typeof pedidoId !== 'string') throw new Error('Mensaje inválido');
      const registro = {
        simulado: true, canal, destinatarioId, asunto, mensaje, evento, pedidoId,
        registradoEn: new Date().toISOString()
      };
      // Una sola escritura serializada evita líneas intercaladas entre eventos.
      queue = queue.then(async () => {
        await fs.mkdir(path.dirname(destino), { recursive: true });
        await fs.appendFile(destino, `${JSON.stringify(registro)}\n`, { encoding: 'utf8', mode: 0o600 });
      });
      await queue;
      return { simulado: true };
    }
  });
}

module.exports = { createOutboxLocal };
