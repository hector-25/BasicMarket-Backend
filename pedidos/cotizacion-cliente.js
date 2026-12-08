'use strict';

const crypto = require('crypto');
const { descuentoCupon } = require('./reglas');

const MAX = 18446744073709551615n;
const ID = /^[1-9][0-9]{0,19}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const IMPORTE = /^(0|[1-9][0-9]{0,19})$/;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
function failure(code) { const e = new Error('Operación no disponible'); e.code = code; return e; }
function amount(value) {
  if (typeof value !== 'string' || !IMPORTE.test(value) || BigInt(value) > MAX) throw failure('INVARIANTE');
  return BigInt(value);
}
function identifier(value) { return typeof value === 'string' && ID.test(value) && BigInt(value) <= MAX; }

// Motor interno sin rutas ni persistencia. No reserva ni garantiza el precio:
// la aprobación futura debe revalidar el snapshot en ambas bases de datos.
function createCotizacionCliente({ core, uuid = crypto.randomUUID } = {}) {
  if (!core || ['preview', 'coupon', 'couponUsed', 'tarifaCliente'].some((key) => typeof core[key] !== 'function') || typeof uuid !== 'function') throw new Error('Configuración inválida');
  return async (actor, input) => {
    if (!actor || actor.rol !== 'cliente' || !identifier(actor.id)) throw failure('DENEGADO');
    if (!exact(input, ['modalidad', 'direccion', 'metodoPago', 'cupon']) ||
        !['retiro', 'domicilio'].includes(input.modalidad) ||
        !(input.modalidad === 'retiro' ? input.direccion === null :
          typeof input.direccion === 'string' && input.direccion.length > 0 && input.direccion.length <= 500 && input.direccion === input.direccion.trim()) ||
        !['efectivo', 'transferencia', 'tarjeta'].includes(input.metodoPago) ||
        !(input.cupon === null || (typeof input.cupon === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(input.cupon)))) throw failure('INVALIDO');
    if (input.metodoPago !== 'efectivo') throw failure('METODO');
    const preview = await core.preview(actor);
    if (!preview || !Array.isArray(preview.items) || !preview.items.length) throw failure('CARRITO');
    if (preview.items.length > 100) throw failure('INVALIDO');
    const seen = new Set(); let sum = 0n;
    const items = preview.items.map((item) => {
      if (!item || !identifier(item.productoId) || seen.has(item.productoId) ||
          typeof item.nombre !== 'string' || !item.nombre.trim() || item.nombre.length > 150 ||
          !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647) throw failure('INVARIANTE');
      seen.add(item.productoId);
      const precio = amount(item.precioCentavos);
      const subtotal = precio * BigInt(item.cantidad);
      if (subtotal > MAX || subtotal !== amount(item.subtotalCentavos)) throw failure('INVARIANTE');
      sum += subtotal;
      if (sum > MAX) throw failure('INVARIANTE');
      return { productoId: item.productoId, nombre: item.nombre, cantidad: item.cantidad,
        precioCentavos: precio.toString(), subtotalCentavos: subtotal.toString() };
    });
    if (sum !== amount(preview.subtotalCentavos)) throw failure('INVARIANTE');
    let cupon = null; let descuento = 0n;
    if (input.cupon !== null) {
      const found = await core.coupon(input.cupon);
      if (!found) throw failure('CUPON');
      if (!identifier(found.id) || !Number.isInteger(found.porcentaje) || found.porcentaje < 1 || found.porcentaje > 100) throw failure('INVARIANTE');
      if (await core.couponUsed(actor.id, found.id)) throw failure('CUPON');
      cupon = { codigo: input.cupon, id: found.id, porcentaje: found.porcentaje };
      descuento = descuentoCupon(sum, found.porcentaje);
    }
    const tarifa = input.modalidad === 'domicilio' ? amount(await core.tarifaCliente(actor)) : 0n;
    const total = sum - descuento + tarifa;
    if (total > MAX) throw failure('INVARIANTE');
    const id = uuid();
    if (typeof id !== 'string' || !UUID.test(id)) throw failure('INVARIANTE');
    return { id, clienteId: actor.id, modalidad: input.modalidad, direccion: input.direccion,
      metodoPago: input.metodoPago, cupon, items, subtotalCentavos: sum.toString(),
      descuentoCentavos: descuento.toString(), tarifaCentavos: tarifa.toString(), totalCentavos: total.toString() };
  };
}

module.exports = { createCotizacionCliente };
