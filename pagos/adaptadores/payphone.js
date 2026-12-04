'use strict';

// Frontera reservada para la integración real: no hace llamadas de red y nunca
// devuelve éxito. El contrato específico requiere aprobación y pruebas sandbox.
function createPayPhoneAdapter() {
  async function unavailable() {
    const error = new Error('Proveedor no disponible');
    error.code = 'NO_DISPONIBLE';
    throw error;
  }
  return Object.freeze({ iniciar: unavailable, consultar: unavailable });
}

module.exports = { createPayPhoneAdapter };
