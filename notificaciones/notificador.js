'use strict';

const { createHash } = require('node:crypto');
const { normalize } = require('./eventos');
const { plantilla } = require('./plantillas');

const CANALES = Object.freeze(['email', 'whatsapp']);

function claveIdempotente({ pedidoId, evento, clienteId, canal }) {
  return createHash('sha256').update(`v1|${pedidoId}|${evento}|${clienteId}|${canal}`, 'utf8').digest('hex');
}

// Orquestador de un evento. Nunca lanza por un fallo de transporte: el estado
// queda registrado como `fallida` y el pedido que originó el evento no cambia.
// El resultado distingue `simulada` (outbox local) de un envío real futuro.
function createNotificador({ store, adapters } = {}) {
  if (!store || typeof store.registrar !== 'function' || typeof store.marcar !== 'function') throw new Error('Configuración inválida');
  const disponibles = adapters && typeof adapters === 'object' ? adapters : {};
  const canales = CANALES.filter((canal) => disponibles[canal] && typeof disponibles[canal].enviar === 'function');
  if (!canales.length) throw new Error('Sin adaptadores de notificación');

  async function notificar(input) {
    const data = normalize(input);
    const { asunto, mensaje } = plantilla(data.evento, data.pedidoId);
    const resultados = [];
    for (const canal of canales) {
      const clave = claveIdempotente({ ...data, canal });
      const registro = await store.registrar({ clave, ...data, canal, asunto, mensaje });
      if (!registro.nueva && registro.estado === 'simulada') {
        resultados.push({ canal, estado: 'simulada', repetido: true });
        continue;
      }
      try {
        const envio = await disponibles[canal].enviar({ canal, destinatarioId: data.clienteId,
          asunto, mensaje, evento: data.evento, pedidoId: data.pedidoId });
        if (!envio || envio.simulado !== true) throw new Error('Envío no confirmado');
        await store.marcar(clave, 'simulada');
        resultados.push({ canal, estado: 'simulada', repetido: false });
      } catch (_) {
        // Un fallo de notificación no revierte pedidos ni pagos; solo se marca.
        try { await store.marcar(clave, 'fallida'); } catch (_) { /* outbox incierto */ }
        resultados.push({ canal, estado: 'fallida', repetido: false });
      }
    }
    return { evento: data.evento, pedidoId: data.pedidoId, notificaciones: resultados };
  }

  return Object.freeze({ notificar, canales });
}

module.exports = { createNotificador, claveIdempotente, CANALES };
