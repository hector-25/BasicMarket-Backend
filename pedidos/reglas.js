'use strict';

// Los importes DECIMAL de catálogo se convierten sin aritmética flotante.
function centavos(precio) {
  if (typeof precio !== 'string' || !/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/.test(precio)) {
    throw new TypeError('Importe inválido');
  }
  const [entero, decimal = ''] = precio.split('.');
  return BigInt(entero) * 100n + BigInt((decimal + '00').slice(0, 2));
}

function subtotal(items) {
  if (!Array.isArray(items) || items.length === 0) throw new TypeError('Items inválidos');
  return items.reduce((total, item) => {
    if (!item || !Number.isSafeInteger(item.cantidad) || item.cantidad <= 0) throw new TypeError('Cantidad inválida');
    return total + centavos(item.precio) * BigInt(item.cantidad);
  }, 0n);
}

function descuentoCupon(subtotalCentavos, porcentaje) {
  if (typeof subtotalCentavos !== 'bigint' || subtotalCentavos < 0n || !Number.isInteger(porcentaje) || porcentaje < 1 || porcentaje > 100) throw new TypeError('Cupón inválido');
  return (subtotalCentavos * BigInt(porcentaje) + 50n) / 100n;
}

// El reloj autoritativo debe obtenerse de la base de datos al persistir la reserva.
function duracionReserva(metodo) {
  switch (metodo) {
    case 'tarjeta': return 15 * 60;
    case 'transferencia': return 24 * 60 * 60;
    case 'efectivo': return 30 * 60;
    default: throw new TypeError('Método inválido');
  }
}

module.exports = { centavos, subtotal, duracionReserva, descuentoCupon };
