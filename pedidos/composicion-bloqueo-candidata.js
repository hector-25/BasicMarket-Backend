'use strict';

const { createOrderService } = require('./servicio');
const { limpiarCarritoConfirmado } = require('./limpieza-carrito-candidata');
const { createReservasClient } = require('./reservas-client');

// Puerto de pruebas/composición: solo el modo RF-03 envía la señal opt-in.
// El servidor no lo activa mientras la coordinación siga incompleta.
function crearClienteReservasBloqueoCandidato({ env, gatewayPort, serviceAuth, fetchImpl } = {}) {
  if (!env || env.RF03_BLOQUEO_CARRITO_CANDIDATO !== 'true') return null;
  return createReservasClient({ gatewayPort, serviceAuth, fetchImpl, rechazoTerminalCandidato: true });
}

// Composición de laboratorio: no utilizada por server.js. Incluso con este
// flag el servidor sigue cerrando el candidato hasta resolver el protocolo.
function crearServicioBloqueoCandidato({ env, pool, core, reservas, notificador = null, repartidorClient = null } = {}) {
  if (!env || env.RF03_BLOQUEO_CARRITO_CANDIDATO !== 'true') return null;
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  return createOrderService({ core, reservas, notificador, repartidorClient,
    finalizarCarrito: (input) => limpiarCarritoConfirmado(pool, input) });
}

module.exports = { crearServicioBloqueoCandidato, crearClienteReservasBloqueoCandidato };
