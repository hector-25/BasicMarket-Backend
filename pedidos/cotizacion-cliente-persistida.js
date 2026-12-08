'use strict';

const { createCotizacionCliente } = require('./cotizacion-cliente');

// Composición interna: no reserva ni habilita rutas. La vigencia es explícita;
// el adaptador valida su formato y solo retorna después de confirmar el commit.
function createGenerarYGuardarCotizacion({ core, store, uuid } = {}) {
  if (!store || typeof store.guardar !== 'function') throw new Error('Configuración inválida');
  const cotizar = createCotizacionCliente({ core, uuid });
  return async function generarYGuardarCotizacion(actor, input, vigenteHasta) {
    const snapshot = await cotizar(actor, input);
    return await store.guardar(actor, snapshot, vigenteHasta);
  };
}

// Composición candidata para HTTP: la vigencia nunca proviene del cliente.
// Mantiene intacta la composición interna existente y no habilita rutas.
function createCotizacionConVigenciaServidor({ core, store, uuid, ahora = Date.now, vigenciaMs = 300000 } = {}) {
  if (typeof ahora !== 'function' || !Number.isSafeInteger(vigenciaMs) || vigenciaMs <= 0) throw new Error('Configuración inválida');
  const generar = createGenerarYGuardarCotizacion({ core, store, uuid });
  return async function cotizar(actor, input) {
    const instante = ahora();
    if (!Number.isSafeInteger(instante) || !Number.isSafeInteger(instante + vigenciaMs)) throw new Error('Configuración inválida');
    const vencimiento = new Date(instante + vigenciaMs);
    if (Number.isNaN(vencimiento.getTime())) throw new Error('Configuración inválida');
    return generar(actor, input, vencimiento.toISOString());
  };
}

module.exports = { createGenerarYGuardarCotizacion, createCotizacionConVigenciaServidor };
