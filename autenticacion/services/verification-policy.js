'use strict';

// Un NULL solo es aceptable para cliente; fechas inválidas o futuras no lo son.
function correoAdmisible(rol, fecha, ahora, permitirClienteNoVerificado = false) {
  if (fecha === null && rol === 'cliente' && permitirClienteNoVerificado === true) return true;
  return fecha instanceof Date && Number.isFinite(fecha.getTime()) && fecha.getTime() <= ahora;
}

module.exports = { correoAdmisible };
