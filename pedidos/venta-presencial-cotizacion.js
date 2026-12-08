'use strict';

const { centavos } = require('./reglas');
const { idValid } = require('../catalogo/app');

function failure(code) { const error = new Error('Operación no disponible'); error.code = code; return error; }
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

// Vista previa exclusivamente: no reserva stock ni garantiza precio futuro.
// La operación de venta deberá volver a validar precio y stock bajo bloqueo.
function createCotizacionPresencial({ catalog } = {}) {
  if (typeof catalog !== 'function') throw new Error('Configuración inválida');
  return async (actor, input) => {
    if (!actor || actor.rol !== 'cajero' || !idValid(actor.id)) throw failure('DENEGADO');
    if (!exact(input, ['items']) || !Array.isArray(input.items) || input.items.length === 0 || input.items.length > 100) throw failure('INVALIDO');
    const seen = new Set();
    for (const item of input.items) {
      if (!exact(item, ['productoId', 'cantidad']) || !idValid(item.productoId) ||
          !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647 || seen.has(item.productoId)) throw failure('INVALIDO');
      seen.add(item.productoId);
    }
    const items = [];
    let total = 0n;
    for (const item of input.items) {
      let product;
      try { product = await catalog(item.productoId); } catch (_) { throw failure('NO_DISPONIBLE'); }
      if (!product) throw failure('STOCK');
      if (product.id !== item.productoId || product.activo !== true || typeof product.nombre !== 'string' ||
          !Number.isInteger(product.stockDisponible) || product.stockDisponible < 0) throw failure('NO_DISPONIBLE');
      if (product.stockDisponible < item.cantidad) throw failure('STOCK');
      let precio;
      try { precio = centavos(product.precio); } catch (_) { throw failure('NO_DISPONIBLE'); }
      const importe = precio * BigInt(item.cantidad);
      total += importe;
      if (total > 18446744073709551615n) throw failure('INVALIDO');
      items.push({ productoId: item.productoId, nombre: product.nombre, cantidad: item.cantidad,
        precioUnitarioCentavos: precio.toString(), subtotalCentavos: importe.toString() });
    }
    return { items, totalCentavos: total.toString() };
  };
}

module.exports = { createCotizacionPresencial };
