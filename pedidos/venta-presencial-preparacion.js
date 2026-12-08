'use strict';

// Preparación aislada; no ejecuta pagos ni reservas y no está expuesta por HTTP.
// El adaptador durable debe serializar la caja y la clave en la misma transacción.
const crypto = require('crypto');
const { idValid } = require('../catalogo/app');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((key) => Object.hasOwn(v, key));
const fail = (code) => { throw Object.assign(new Error('Operación no disponible'), { code }); };
const amount = (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(v) && BigInt(v) <= BigInt(Number.MAX_SAFE_INTEGER);
function createPreparacionVenta({ cotizar, store } = {}) {
  if (typeof cotizar !== 'function' || !store || typeof store.buscar !== 'function' || typeof store.preparar !== 'function') throw new Error('Configuración inválida');
  return async (actor, input) => {
    if (!actor || actor.rol !== 'cajero' || !idValid(actor.id)) fail('DENEGADO');
    if (!exact(input, ['clave', 'cajaId', 'items', 'totalEsperadoCentavos', 'efectivoRecibidoCentavos']) || typeof input.clave !== 'string' || !UUID.test(input.clave) ||
        typeof input.cajaId !== 'string' || !UUID.test(input.cajaId) || !amount(input.totalEsperadoCentavos) || !amount(input.efectivoRecibidoCentavos)) fail('INVALIDO');
    // Validar y ordenar la carga ANTES de cualquier efecto, incluidos reintentos.
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 100) fail('INVALIDO');
    const seen = new Set();
    for (const item of input.items) {
      if (!exact(item, ['productoId', 'cantidad']) || !idValid(item.productoId) || !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647 || seen.has(item.productoId)) fail('INVALIDO');
      seen.add(item.productoId);
    }
    const solicitud = { cajaId: input.cajaId, items: input.items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad })).sort((a, b) => BigInt(a.productoId) < BigInt(b.productoId) ? -1 : 1), totalEsperadoCentavos: input.totalEsperadoCentavos, efectivoRecibidoCentavos: input.efectivoRecibidoCentavos };
    const hash = crypto.createHash('sha256').update(JSON.stringify(['venta', actor.id, solicitud])).digest();
    // Una lectura previa no autoriza crear ni cargar de nuevo. El store debe
    // verificar atómicamente hash y clave y recuperar el snapshot original.
    const previa = await store.buscar({ actor, clave: input.clave, hash });
    if (previa) return previa;
    const cotizacion = await cotizar(actor, { items: solicitud.items });
    if (!cotizacion || !amount(cotizacion.totalCentavos) || BigInt(cotizacion.totalCentavos) === 0n || BigInt(cotizacion.totalCentavos) > BigInt(solicitud.efectivoRecibidoCentavos)) fail('INVALIDO');
    if (cotizacion.totalCentavos !== solicitud.totalEsperadoCentavos) fail('PRECIO');
    return store.preparar({ actor, clave: input.clave, solicitud, hash, cotizacion });
  };
}
module.exports = { createPreparacionVenta };
