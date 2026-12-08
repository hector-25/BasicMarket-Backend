'use strict';

const { centavos } = require('./reglas');

// Compara la respuesta autoritativa con el pedido durable, no con el cliente.
// No realiza escrituras ni autoriza por sí sola un vaciado del carrito.
function reservaCoincide(order, reserva) {
  if (!order || !order.reserva || !reserva || reserva.id !== order.reserva.reservaId ||
      !['reservada', 'confirmada'].includes(reserva.estado) ||
      !Array.isArray(order.items) || !order.items.length || !Array.isArray(reserva.items) ||
      reserva.items.length !== order.items.length) return false;
  const snapshots = new Map();
  for (const item of order.items) {
    if (!item || typeof item.productoId !== 'string' || !/^[1-9][0-9]*$/.test(item.productoId) ||
        !Number.isInteger(item.cantidad) || item.cantidad < 1 ||
        typeof item.precioCentavos !== 'string' || !/^(0|[1-9][0-9]*)$/.test(item.precioCentavos) ||
        snapshots.has(item.productoId)) return false;
    snapshots.set(item.productoId, item);
  }
  const vistos = new Set();
  for (const item of reserva.items) {
    if (!item || vistos.has(item.productoId)) return false;
    const expected = snapshots.get(item.productoId);
    if (!expected || expected.cantidad !== item.cantidad) return false;
    try { if (centavos(item.precio) !== BigInt(expected.precioCentavos)) return false; } catch (_) { return false; }
    vistos.add(item.productoId);
  }
  return vistos.size === snapshots.size;
}

module.exports = { reservaCoincide };
