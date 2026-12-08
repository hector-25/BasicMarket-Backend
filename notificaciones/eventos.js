'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[1-9][0-9]{0,19}$/;
const MAX = 18446744073709551615n;

// Catálogo cerrado de eventos. El servicio no acepta texto libre ni canales
// elegidos por el llamador: el evento determina el mensaje y los canales.
const EVENTOS = Object.freeze({
  pedido_confirmado: 'Pedido confirmado',
  pedido_en_preparacion: 'Pedido en preparación',
  pedido_listo_retiro: 'Pedido listo para retiro',
  pedido_en_reparto: 'Pedido en reparto',
  pedido_entregado: 'Pedido entregado',
  pedido_cancelado: 'Pedido cancelado'
});

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

function normalize(input) {
  if (!exact(input, ['evento', 'pedidoId', 'clienteId']) ||
      typeof input.evento !== 'string' || !Object.hasOwn(EVENTOS, input.evento) ||
      typeof input.pedidoId !== 'string' || !UUID.test(input.pedidoId) ||
      typeof input.clienteId !== 'string' || !ID.test(input.clienteId) || BigInt(input.clienteId) > MAX) {
    throw Object.assign(new Error('Datos inválidos'), { code: 'INVALIDO' });
  }
  return Object.freeze({ evento: input.evento, pedidoId: input.pedidoId, clienteId: input.clienteId });
}

module.exports = { EVENTOS, normalize, exact, UUID, ID };
