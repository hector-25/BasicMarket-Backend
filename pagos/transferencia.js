'use strict';

const { iniciar } = require('./transferencia-reglas');

function fail(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }

// El puerto retener debe serializar contra cancelación y expiración y proteger
// durablemente la reserva de 24 h en Catálogo. Una simple lectura no lo cumple.
// El adaptador real todavía no existe; no conectar esta función a server.js.
function createTransferencia({ pedidos, store } = {}) {
  if (!pedidos || typeof pedidos.retener !== 'function' || !store || typeof store.preparar !== 'function') {
    throw new Error('Configuración inválida');
  }
  async function crear(actor, body) {
    const input = iniciar(actor, body);
    const held = await pedidos.retener(actor, input.pedidoId, input.clave);
    if (!held || held.pedidoId !== input.pedidoId || held.clienteId !== input.actorId ||
        held.metodoPago !== 'transferencia' || held.clave !== input.clave ||
        held.estado !== 'retenido' || held.reservaProtegida !== true ||
        typeof held.totalCentavos !== 'string' || !/^[1-9][0-9]*$/.test(held.totalCentavos) ||
        BigInt(held.totalCentavos) > BigInt(Number.MAX_SAFE_INTEGER)) fail('INCIERTO');
    const intent = await store.preparar({ clave: input.clave, pedidoId: input.pedidoId,
      actorId: input.actorId, metodo: 'transferencia', importeCentavos: Number(held.totalCentavos),
      motivo: 'inicio_transferencia' });
    if (!intent || typeof intent.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(intent.id) ||
        intent.estado !== 'preparado') fail('INCIERTO');
    return { id: intent.id, pedidoId: input.pedidoId, metodo: 'transferencia',
      estado: 'pendiente_comprobante', importeCentavos: Number(held.totalCentavos) };
  }
  return Object.freeze({ crear });
}

module.exports = { createTransferencia };
