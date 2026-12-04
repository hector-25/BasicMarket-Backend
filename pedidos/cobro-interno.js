'use strict';

function failure(code) { return Object.assign(new Error('Operación no disponible'), { code }); }
function createCobroInterno({ core, guardia, comprobarEsquema } = {}) {
  if (!core || typeof core.barreraPago !== 'function' || typeof core.readOrder !== 'function' ||
      typeof core.readPaymentInfo !== 'function' || !guardia || typeof guardia.proteger !== 'function' || typeof comprobarEsquema !== 'function') throw new Error('Configuración inválida');
  async function retener(actor, pedidoId, clave) {
    if (!await comprobarEsquema()) throw failure('NO_DISPONIBLE');
    const result = await core.barreraPago(actor, pedidoId, clave, 'adquirir', 'efectivo_recibido');
    const order = await core.readOrder(pedidoId);
    if (!order || !order.reserva || order.reserva.estado !== 'confirmado') throw failure('INCIERTO');
    // Implementación real debe tomar FOR UPDATE sobre la reserva confirmada e
    // insertar la guardia en la misma transacción antes de devolver éxito.
    const protectedReservation = await guardia.proteger(order.reserva.reservaId);
    if (!protectedReservation || protectedReservation.id !== order.reserva.reservaId || protectedReservation.estado !== 'confirmada' || protectedReservation.protegida !== true) throw failure('INCIERTO');
    return { estado: result.estado, totalCentavos: result.totalCentavos };
  }
  async function registrar(actor, pedidoId, clave) {
    if (!await comprobarEsquema()) throw failure('NO_DISPONIBLE');
    return core.barreraPago(actor, pedidoId, clave, 'registrar', 'efectivo_recibido');
  }
  async function ver(actor, pedidoId) {
    if (!await comprobarEsquema()) throw failure('NO_DISPONIBLE');
    if (!actor || !['cliente', 'administrador'].includes(actor.rol)) throw failure('DENEGADO');
    const order = await core.readPaymentInfo(pedidoId);
    if (!order || (actor.rol === 'cliente' && actor.id !== order.clienteId)) throw failure('DENEGADO');
    return order;
  }
  return Object.freeze({ retener, registrar, ver });
}
module.exports = { createCobroInterno };
