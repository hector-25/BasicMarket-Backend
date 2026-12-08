'use strict';

const { centavos, descuentoCupon } = require('./reglas');
const { reservaCoincide } = require('./reserva-carrito-verificacion');

// Orquestación del pedido en efectivo. No hay pagos: la confirmación de efectivo
// significa que el personal recibió el pedido, no que un cobro fue simulado.
function failure(code) { const e = new Error('Operación no disponible'); e.code = code; return e; }

function createOrderService({ core, reservas, notificador = null, repartidorClient = null, finalizarCarrito = null } = {}) {
  if (!core || typeof core.prepare !== 'function' || typeof core.readOrder !== 'function' ||
      !reservas || typeof reservas.crear !== 'function') throw new Error('Configuración inválida');
  if (finalizarCarrito !== null && (typeof finalizarCarrito !== 'function' || typeof reservas.consultar !== 'function')) throw new Error('Configuración inválida');
  const motivoReserva = (orderId) => `pedido:${orderId}`;
  const abiertos = ['preparado', 'incierto', 'reservado', 'confirmado', 'liberacion_pendiente'];
  const EVENTO = Object.freeze({ confirmar: 'pedido_confirmado', preparar: 'pedido_en_preparacion',
    listo: 'pedido_listo_retiro', reparto: 'pedido_en_reparto', entregar: 'pedido_entregado',
    cancelar: 'pedido_cancelado' });

  // Solo admite una respuesta interna ya recibida de Catálogo, nunca datos del
  // cliente. No interpreta una reserva «reservada» como confirmación humana.
  async function finalizarSiConfirmada(order, result) {
    if (!finalizarCarrito) return;
    if (!result || result.kind !== 'ok' || !result.reserva || result.reserva.estado !== 'confirmada' ||
        !reservaCoincide(order, result.reserva)) throw failure('INCIERTO');
    try {
      await finalizarCarrito({ clienteId: order.clienteId, pedidoId: order.id, reserva: result.reserva });
    } catch (_) { throw failure('INCIERTO'); }
  }

  // Notificación best-effort: el pedido ya quedó confirmado en MySQL y un fallo
  // del servicio de Notificaciones no puede revertirlo ni retrasar la respuesta.
  function avisar(action, order) {
    if (!notificador || typeof notificador.notificar !== 'function' || !order || !EVENTO[action]) return;
    Promise.resolve()
      .then(() => notificador.notificar({ evento: EVENTO[action], pedidoId: order.id, clienteId: order.clienteId }))
      .catch(() => { /* fallo aislado: no altera el pedido */ });
  }

  async function liberar(orderId, reservaId, actor, motivo) {
    // Solo un pedido durablemente cancelado puede liberar; no confiar en el
    // snapshot anterior a la transición ni en el resultado de un commit incierto.
    const current = await core.readOrder(orderId);
    if (!current || current.estado !== 'cancelado' || !current.reserva || current.reserva.reservaId !== reservaId) {
      throw failure('INCIERTO');
    }
    const result = await reservas.liberar(reservaId, { actorId: actor.id, motivo });
    if (result.kind === 'ok' || result.kind === 'not_found') {
      return core.setIntent(reservaId, abiertos, 'liberado');
    }
    if (result.kind === 'conflict') {
      // Puede estar ya liberada o consumida: se consulta antes de afirmar nada.
      const current = await reservas.consultar(reservaId);
      if (current.kind === 'ok' && current.reserva.estado === 'liberada') {
        return core.setIntent(reservaId, abiertos, 'liberado');
      }
    }
    return false;
  }

  // Crea la reserva o resuelve un intento previo. Es idempotente por reserva_id:
  // repetir la misma carga devuelve el estado persistido, no una nueva reserva.
  // La reserva se atribuye siempre al cliente dueño del pedido, no al operador
  // que reconcilia, para que el reintento conserve la huella original.
  async function reservar(actor, order) {
    const intent = order.reserva;
    if (!intent) throw failure('RESERVA');
    if (!['preparado', 'incierto'].includes(intent.estado)) return { order, uncertain: false };
    const items = order.items.map((item) => ({ productoId: item.productoId, cantidad: item.cantidad }));
    const result = await reservas.crear({ id: intent.reservaId, actorId: order.clienteId,
      motivo: motivoReserva(order.id), metodo: 'efectivo', items });
    if (result.kind === 'ok') {
      if (finalizarCarrito && (!result.reserva || !['reservada', 'confirmada', 'liberada', 'consumida'].includes(result.reserva.estado) ||
          !Array.isArray(result.reserva.items))) throw failure('INCIERTO');
      // El precio y la cantidad autoritativos son los que devolvió Catálogo bajo lock.
      const vistos = new Set();
      const mismatch = result.reserva.id !== intent.reservaId ||
        result.reserva.items.length !== order.items.length || result.reserva.items.some((item) => {
        if (!item || vistos.has(item.productoId)) return true;
        vistos.add(item.productoId);
        const snapshot = order.items.find((value) => value.productoId === item.productoId);
        if (!snapshot || item.cantidad !== snapshot.cantidad) return true;
        try { return centavos(item.precio) !== BigInt(snapshot.precioCentavos); } catch (_) { return true; }
        });
      const current = await core.readOrder(order.id);
      if (current.estado === 'cancelado' || mismatch) {
        // La cancelación obtiene el mismo lock que la barrera de cobro. Nunca
        // liberar primero: otra solicitud podría cobrar entre ambas operaciones.
        if (mismatch && current.estado !== 'cancelado') {
          await core.transition(actor, order.id, 'cancelar', 'precio_cambiado');
        }
        const released = await liberar(order.id, intent.reservaId, actor, mismatch ? 'precio_cambiado' : 'pedido_cancelado');
        if (!released) await core.setIntent(intent.reservaId, ['preparado', 'incierto', 'reservado'], 'liberacion_pendiente');
        if (mismatch) throw failure('PRECIO');
        return { order: await core.readOrder(order.id) };
      }
      if (result.reserva.estado === 'consumida') throw failure('INVARIANTE');
      if (result.reserva.estado === 'liberada') {
        // La reserva ya no retiene existencias: el pedido no puede cumplirse.
        if (current.estado !== 'cancelado') await core.transition(actor, order.id, 'cancelar', 'reserva_perdida');
        await core.setIntent(intent.reservaId, ['preparado', 'incierto'], 'liberado');
        throw failure('RESERVA');
      }
      const target = result.reserva.estado === 'confirmada' ? 'confirmado' : 'reservado';
      if (finalizarCarrito && target === 'confirmado' && !reservaCoincide(order, result.reserva)) throw failure('INCIERTO');
      if (!await core.setIntent(intent.reservaId, ['preparado', 'incierto'], target)) throw failure('INVARIANTE');
      if (finalizarCarrito && target === 'confirmado') await finalizarSiConfirmada(order, result);
      return { order: await core.readOrder(order.id), uncertain: false };
    }
    if (result.kind === 'terminal' || result.kind === 'conflict' || result.kind === 'invalid') {
      // Un rechazo no demuestra que otro reintento en vuelo no vaya a crear la
      // misma reserva después; incluso el rechazo terminal no basta para cerrar
      // las carreras de cancelación y limpieza. Conservar el marcador.
      if (finalizarCarrito) {
        try { await core.markUncertain(intent.reservaId); } catch (_) { /* conserva marcador */ }
        return { order: await core.readOrder(order.id), uncertain: true };
      }
      // No se creó reserva: el pedido preparado se cancela y no se cobra nada.
      await core.transition(actor, order.id, 'cancelar', result.code === 'STOCK' ? 'sin_existencias' : 'reserva_rechazada');
      await core.setIntent(intent.reservaId, ['preparado', 'incierto'], 'rechazado');
      throw failure(result.code === 'STOCK' ? 'STOCK' : 'RESERVA');
    }
    try { await core.markUncertain(intent.reservaId); } catch (_) { /* ya marcado por otro intento */ }
    return { order: await core.readOrder(order.id), uncertain: true };
  }

  async function comprar(actor, input) {
    if (!input || input.metodoPago !== 'efectivo') throw failure('METODO');
    const prepared = await core.prepare(actor, input);
    let order = await core.readOrder(prepared.pedidoId);
    if (!order) throw failure('NO_DISPONIBLE');
    if (order.estado === 'cancelado') return { order, repetido: prepared.repetido };
    if (prepared.repetido) {
      // Reintento del cliente: intenta resolver una reserva pendiente sin duplicar.
      if (order.reserva && ['preparado', 'incierto'].includes(order.reserva.estado)) {
        try { await reservar(actor, order); } catch (error) {
          if (!['STOCK', 'PRECIO', 'RESERVA'].includes(error.code)) throw error;
        }
        order = await core.readOrder(prepared.pedidoId);
      }
      if (finalizarCarrito && order.estado !== 'cancelado' && order.reserva && order.reserva.estado === 'confirmado') {
        await finalizarSiConfirmada(order, await reservas.consultar(order.reserva.reservaId));
      }
      return { order, repetido: true };
    }
    const result = await reservar(actor, order);
    return { order: result.order, repetido: false, uncertain: !!result.uncertain };
  }

  async function confirmar(actor, order, motivo) {
    if (order.metodoPago !== 'efectivo') throw failure('METODO');
    if (order.estado !== 'pendiente_confirmacion') throw failure('TRANSICION');
    const intent = order.reserva;
    if (!intent) throw failure('RESERVA');
    if (intent.estado === 'confirmado') {
      if (finalizarCarrito) await finalizarSiConfirmada(order, await reservas.consultar(intent.reservaId));
      // La reserva ya estaba confirmada y solo falta avanzar el pedido.
      const transition = await core.transition(actor, order.id, 'confirmar', motivo);
      const current = await core.readOrder(order.id);
      avisar('confirmar', current);
      return { order: current, transition };
    }
    if (intent.estado !== 'reservado') throw failure('RESERVA');
    const result = await reservas.confirmar(intent.reservaId, { actorId: actor.id, motivo });
    if (result.kind === 'unknown' || result.kind === 'denied') throw failure('INCIERTO');
    if (result.kind !== 'ok') throw failure(result.code === 'VENCIDA' ? 'VENCIDA' : 'RESERVA');
    if (!result.reserva || result.reserva.id !== intent.reservaId || result.reserva.estado !== 'confirmada') throw failure('INCIERTO');
    try {
      const transition = await core.transition(actor, order.id, 'confirmar', motivo);
      if (!await core.setIntent(intent.reservaId, ['reservado'], 'confirmado')) throw failure('INCIERTO');
      const current = await core.readOrder(order.id);
      if (finalizarCarrito) await finalizarSiConfirmada(current, result);
      avisar('confirmar', current);
      return { order: current, transition };
    } catch (error) {
      // Otra confirmación pudo completar la transición (o el commit ser
      // incierto). Liberar aquí podría quitar stock a un pedido confirmado o
      // incluso cobrado. Conservar la reserva y reconciliar según el estado
      // durable del pedido; un pedido cancelado se libera al reconciliarlo.
      throw failure('INCIERTO');
    }
  }

  async function cancelar(actor, order, motivo) {
    const transition = await core.transition(actor, order.id, 'cancelar', motivo);
    const intent = transition.reserva;
    if (!intent || !abiertos.includes(intent.estado)) {
      const current = await core.readOrder(order.id);
      avisar('cancelar', current);
      return { order: current, transition, releasePending: false };
    }
    const released = await liberar(order.id, intent.reservaId, actor, 'cancelacion');
    if (!released) {
      await core.setIntent(intent.reservaId, ['preparado', 'incierto', 'reservado', 'confirmado'], 'liberacion_pendiente');
    }
    const current = await core.readOrder(order.id);
    avisar('cancelar', current);
    return { order: current, transition, releasePending: !released };
  }

  async function avanzar(actor, orderId, action, motivo) {
    const order = await core.readOrder(orderId);
    if (!order) throw failure('NO_EXISTE');
    if (action === 'confirmar') return confirmar(actor, order, motivo);
    if (action === 'cancelar') return cancelar(actor, order, motivo);
    if (!['preparar', 'listo', 'reparto', 'entregar'].includes(action)) throw failure('INVALIDO');
    // Antes de despachar se comprueba de nuevo contra Auth que el repartidor
    // asignado siga habilitado. Un timeout no se interpreta como habilitado.
    if (action === 'reparto' && repartidorClient) {
      if (!order.repartidorId) throw failure('SIN_REPARTIDOR');
      const verification = await repartidorClient.habilitado(order.repartidorId);
      if (verification.kind === 'unknown') throw failure('INCIERTO');
      if (verification.kind !== 'ok' || verification.habilitado !== true) throw failure('SIN_REPARTIDOR');
    }
    const intent = order.reserva;
    // Ninguna preparación ni entrega sin una reserva de efectivo confirmada.
    if (!intent || intent.estado !== 'confirmado') throw failure('RESERVA');
    const transition = await core.transition(actor, orderId, action, motivo);
    let consumePending = false;
    if (action === 'entregar') {
      const result = await reservas.consumir(intent.reservaId, { actorId: actor.id, motivo });
      if (result.kind === 'ok') await core.setIntent(intent.reservaId, ['reservado', 'confirmado'], 'consumido');
      else {
        consumePending = true;
        await core.note(orderId, actor.id, 'consumo_pendiente', 'resultado_no_verificado');
      }
    }
    const current = await core.readOrder(orderId);
    avisar(action, current);
    return { order: current, transition, consumePending };
  }

  // Valida en Auth que la cuenta sea un repartidor habilitado antes de escribir
  // la asignación. El ID enviado por el administrador nunca se confía solo.
  async function asignar(actor, orderId, repartidorId, motivo) {
    if (!repartidorClient || typeof repartidorClient.habilitado !== 'function') throw failure('NO_DISPONIBLE');
    if (!actor || actor.rol !== 'administrador') throw failure('DENEGADO');
    const verification = await repartidorClient.habilitado(repartidorId);
    if (verification.kind === 'unknown') throw failure('INCIERTO');
    if (verification.kind !== 'ok' || verification.habilitado !== true) throw failure('DENEGADO');
    return core.asignarRepartidor(actor, orderId, repartidorId, motivo);
  }

  async function reconciliar(actor, orderId, motivo) {
    if (typeof motivo !== 'string') throw failure('INVALIDO');
    let order = await core.readOrder(orderId);
    if (!order) throw failure('NO_EXISTE');
    const intent = order.reserva;
    if (!intent) throw failure('RESERVA');
    if (order.estado === 'cancelado') {
      if (abiertos.includes(intent.estado)) {
        const released = await liberar(orderId, intent.reservaId, actor, motivo);
        if (!released) await core.setIntent(intent.reservaId, ['preparado', 'incierto', 'reservado', 'confirmado'], 'liberacion_pendiente');
      }
      return { order: await core.readOrder(orderId), accion: 'liberar' };
    }
    if (finalizarCarrito && intent.estado === 'confirmado') {
      const evidencia = await reservas.consultar(intent.reservaId);
      await finalizarSiConfirmada(order, evidencia);
    }
    if (['preparado', 'incierto'].includes(intent.estado)) {
      await reservar(actor, order);
      return { order: await core.readOrder(orderId), accion: 'reservar' };
    }
    const current = order.reserva;
    if (!current) return { order, accion: 'ninguna' };
    if (order.estado === 'entregado' && ['reservado', 'confirmado'].includes(current.estado)) {
      const result = await reservas.consumir(current.reservaId, { actorId: actor.id, motivo });
      if (result.kind === 'ok' && await core.setIntent(current.reservaId, ['reservado', 'confirmado'], 'consumido')) {
        return { order: await core.readOrder(orderId), accion: 'consumir' };
      }
      return { order: await core.readOrder(orderId), accion: 'consumo_pendiente' };
    }
    if (order.estado !== 'pendiente_confirmacion' && current.estado === 'reservado') {
      const result = await reservas.confirmar(current.reservaId, { actorId: actor.id, motivo });
      if (result.kind !== 'ok' || !result.reserva || result.reserva.id !== current.reservaId || result.reserva.estado !== 'confirmada') {
        return { order: await core.readOrder(orderId), accion: 'confirmacion_pendiente' };
      }
      if (!await core.setIntent(current.reservaId, ['reservado'], 'confirmado')) throw failure('INCIERTO');
      if (finalizarCarrito) await finalizarSiConfirmada(await core.readOrder(orderId), result);
      return { order: await core.readOrder(orderId), accion: 'confirmar' };
    }
    return { order, accion: 'ninguna' };
  }

  async function cupon(actor, codigo) {
    const preview = await core.preview(actor);
    const coupon = await core.coupon(codigo);
    if (!coupon) throw failure('CUPON');
    if (await core.couponUsed(actor.id, coupon.id)) throw failure('CUPON');
    const descuento = descuentoCupon(BigInt(preview.subtotalCentavos), coupon.porcentaje);
    const total = BigInt(preview.subtotalCentavos) - descuento;
    return { codigo, porcentaje: coupon.porcentaje, subtotalCentavos: preview.subtotalCentavos,
      descuentoCentavos: descuento.toString(), totalCentavos: total.toString(), items: preview.items };
  }

  // Autorización de lectura independiente de la del Gateway: un cliente solo
  // ve su pedido y el cajero solo pedidos de retiro.
  async function ver(actor, orderId) {
    if (!actor || !['cliente', 'administrador', 'cajero', 'repartidor'].includes(actor.rol)) throw failure('DENEGADO');
    const order = await core.readOrder(orderId);
    if (!order) return null;
    if (actor.rol === 'cliente' && order.clienteId !== actor.id) throw failure('DENEGADO');
    if (actor.rol === 'cajero' && order.modalidad !== 'retiro') throw failure('DENEGADO');
    if (actor.rol === 'repartidor' && order.repartidorId !== actor.id) throw failure('DENEGADO');
    return order;
  }

  async function listar(actor) {
    if (!actor) throw failure('DENEGADO');
    if (actor.rol === 'cliente') return core.listOrders({ clienteId: actor.id });
    if (actor.rol === 'cajero') return core.listOrders({ modalidad: 'retiro' });
    if (actor.rol === 'administrador') return core.listOrders({});
    if (actor.rol === 'repartidor') return core.listOrders({ repartidorId: actor.id });
    throw failure('DENEGADO');
  }

  return Object.freeze({ comprar, avanzar, reconciliar, cupon, ver, listar, asignar });
}

module.exports = { createOrderService };
