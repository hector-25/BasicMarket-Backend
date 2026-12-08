'use strict';

// Máquina candidata inyectable. Cada transición del store debe ser atómica,
// durable e idempotente, verificar actor/clave/versión y proteger la caja.
// La composición HTTP es candidata: exige preflight y flags apagados por defecto.
const fail = () => { throw Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); };
const validPayment = (p, v) => p && p.kind === 'ok' && p.pago && p.pago.estado === 'pagado' &&
  p.pago.clave === v.clave && p.pago.reservaId === v.clave && p.pago.ventaId === v.id &&
  p.pago.cajaId === v.cajaId && p.pago.cajeroId === v.actorId && p.pago.importeCentavos === v.totalCentavos;
function createOrquestadorVentaPresencial({ preparar, store, reservas, catalogo, pagos } = {}) {
  if (typeof preparar !== 'function' || !store || ['obtener', 'registrarReserva', 'retenerCobro', 'registrarPago', 'completar'].some((k) => typeof store[k] !== 'function') ||
      !reservas || typeof reservas.crear !== 'function' || !catalogo || ['proteger', 'consultar', 'consumir'].some((k) => typeof catalogo[k] !== 'function') ||
      !pagos || ['cobrar', 'consultar'].some((k) => typeof pagos[k] !== 'function')) throw new Error('Configuración inválida');
  async function avanzar(actor, input) {
    await preparar(actor, input);
    let v = await store.obtener(actor, input.clave);
    if (!v || v.clave !== input.clave || v.actorId !== actor.id) fail();
    if (v.fase === 'completada') return v.resultado || fail();
    if (v.fase === 'preparada') {
      const reserva = await reservas.crear({ clave: v.clave, actorId: v.actorId, items: v.items, totalEsperadoCentavos: v.totalEsperadoCentavos, efectivoRecibidoCentavos: v.efectivoRecibidoCentavos });
      if (!reserva || reserva.id !== v.clave || reserva.estado !== 'reservada' || reserva.totalCentavos !== v.totalEsperadoCentavos) fail();
      await store.registrarReserva(actor, v.clave, reserva);
      v = await store.obtener(actor, v.clave);
    }
    if (v && v.fase === 'reservada') {
      const protectedResult = await catalogo.proteger(v.clave, v.actorId);
      if (!protectedResult || protectedResult.kind !== 'ok') fail();
      const evidence = await catalogo.consultar(v.clave);
      if (!evidence || evidence.kind !== 'ok' || !evidence.reserva || evidence.reserva.id !== v.clave || evidence.reserva.estado !== 'reservada' || evidence.reserva.protegida !== true) fail();
      await store.retenerCobro(actor, v.clave);
      v = await store.obtener(actor, v.clave);
    }
    if (v && v.fase === 'cobro_retenido') {
      const inputPago = { clave: v.clave, ventaId: v.id, cajaId: v.cajaId, cajeroId: v.actorId };
      // El cobro es idempotente por clave y Pagos verifica la guardia propia;
      // un timeout se deja para reconciliación, sin avanzar ni compensar.
      let p;
      try { p = await pagos.cobrar(inputPago); } catch (_) { p = null; }
      // Un timeout puede ocultar un commit exitoso. Consultar la misma clave;
      // ni la ausencia ni un fallo de consulta demuestran ausencia de cobro.
      if (!p || p.kind !== 'ok') {
        try { p = await pagos.consultar(v.clave); } catch (_) { p = null; }
      }
      if (!validPayment(p, v)) fail();
      await store.registrarPago(actor, v.clave, p.pago);
      v = await store.obtener(actor, v.clave);
    }
    if (v && v.fase === 'pagada') {
      const p = await pagos.consultar(v.clave);
      if (!validPayment(p, v)) fail();
      const consumed = await catalogo.consumir(v.clave, v.actorId);
      if (!consumed || consumed.kind !== 'ok' || !consumed.reserva || consumed.reserva.id !== v.clave || consumed.reserva.estado !== 'consumida') fail();
      const result = await store.completar(actor, v.clave, p.pago, consumed.reserva);
      if (!result || !result.venta || result.venta.estado !== 'completada') fail();
      return result;
    }
    if (v && v.fase === 'completada' && v.resultado) return v.resultado;
    fail();
  }
  return Object.freeze({ avanzar });
}
module.exports = { createOrquestadorVentaPresencial };
