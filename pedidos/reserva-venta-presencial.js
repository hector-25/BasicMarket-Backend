'use strict';

const { centavos } = require('./reglas');
const { idValid } = require('../catalogo/app');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const amount = (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(v) && BigInt(v) <= BigInt(Number.MAX_SAFE_INTEGER);
const uncertain = () => { throw Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); };

// Puerto candidato aislado. `intento` debe provenir de la transacción durable
// de Pedidos; no acepta datos de una petición HTTP directamente.
function createReservaVentaPresencial({ reservas } = {}) {
  if (!reservas || typeof reservas.crear !== 'function' || typeof reservas.consultar !== 'function') throw new Error('Configuración inválida');
  function validar(intento, result) {
    if (!result || result.kind !== 'ok' || !result.reserva) uncertain();
    const r = result.reserva;
    if (r.id !== intento.clave || r.estado !== 'reservada' || r.metodo !== 'efectivo' || !Array.isArray(r.items) || r.items.length !== intento.items.length) uncertain();
    const seen = new Set(); let total = 0n;
    for (const item of r.items) {
      if (!item || !idValid(item.productoId) || seen.has(item.productoId) || !Number.isInteger(item.cantidad) || item.cantidad < 1) uncertain();
      seen.add(item.productoId);
      const wanted = intento.items.find((p) => p.productoId === item.productoId);
      if (!wanted || wanted.cantidad !== item.cantidad) uncertain();
      let price;
      try { price = centavos(item.precio); } catch (_) { uncertain(); }
      total += price * BigInt(item.cantidad);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) uncertain();
    }
    // Una divergencia puede haber dejado stock reservado: no asumir rollback,
    // ni liberar ni cobrar hasta contar con reconciliación segura.
    if (total.toString() !== intento.totalEsperadoCentavos || total > BigInt(intento.efectivoRecibidoCentavos)) uncertain();
    return { id: r.id, estado: r.estado, totalCentavos: total.toString(), items: r.items };
  }
  function check(intento) {
    if (!intento || typeof intento.clave !== 'string' || !UUID.test(intento.clave) || !idValid(intento.actorId) ||
        !amount(intento.totalEsperadoCentavos) || !amount(intento.efectivoRecibidoCentavos) || !Array.isArray(intento.items) ||
        !intento.items.length || intento.items.length > 100 || intento.items.some((item) => !item || !idValid(item.productoId) ||
          !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647) ||
        new Set(intento.items.map((item) => item.productoId)).size !== intento.items.length) uncertain();
  }
  return Object.freeze({
    async crear(intento) {
      check(intento);
      let response;
      try { response = await reservas.crear({ id: intento.clave, actorId: intento.actorId, motivo: 'venta_presencial', metodo: 'efectivo', items: intento.items.map(({ productoId, cantidad }) => ({ productoId, cantidad })) }); }
      catch (_) { uncertain(); }
      return validar(intento, response);
    },
    async consultar(intento) {
      check(intento);
      let response; try { response = await reservas.consultar(intento.clave); } catch (_) { uncertain(); }
      return validar(intento, response);
    }
  });
}
module.exports = { createReservaVentaPresencial };
