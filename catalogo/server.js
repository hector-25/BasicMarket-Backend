'use strict';

const mysql = require('mysql2/promise');
const { readPort } = require('../config/port');
const { createRepository } = require('./repository');
const { createAuthorization } = require('./authorization');
const { createApp } = require('./app');
const { createCatalogPool } = require('./database');
const { readOrigins } = require('../config/origins');
const { createDiagnostics } = require('./diagnostics');
const { createServiceAuth } = require('../interno/servicio');
const { createMysqlReservasStore } = require('./reservas/mysql-store');
const { createReservas } = require('./reservas');
const { createLimpieza } = require('./reservas/limpieza');
const { createReservationsRouter } = require('./reservas/http');
const { createGuardiaCobro } = require('./reservas/guardia-cobro');
const { createComposicionPresencial } = require('./reservas/composicion-presencial');
const { createReporteInterno } = require('./reporte-interno');
const express = require('express');

const env = process.env;
const port = readPort(env, 'CATALOGO_PORT', 4002);
// La configuración inválida deja el repositorio cerrado y no crea pool.
const diagnostic = createDiagnostics(env);
const pool = createCatalogPool(env, mysql.createPool, diagnostic);
const repository = pool ? createRepository(pool) : null;
// Frontera interna: sin clave de servicio válida o sin pool, queda cerrada (503).
const interno = (() => {
  const router = express.Router();
  router.use(createComposicionPresencial({ env, pool, gatewayPort: readPort(env, 'GATEWAY_PORT', 4000) }));
  if (!pool) return router;
  if (env.REPORTES_ENABLED === 'true') {
    try { router.use(createReporteInterno({ pool, serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'reportes' }) })); } catch (_) { diagnostic('REPORTE', 'NO_INICIALIZADO'); }
  }
  try {
    const store = createMysqlReservasStore(pool);
    router.use(createReservationsRouter({
      reservas: createReservas(store),
      reservasTerminal: env.RF03_RECHAZO_TERMINAL_CANDIDATO === 'true' ? createReservas(store, { rechazoTerminalCandidato: true }) : null,
      serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' }),
      limpieza: env.RESERVAS_CLEANUP_ENABLED === 'true' ? createLimpieza({ store }) : null,
      guardiaCobro: env.PAGOS_EFECTIVO_CANDIDATO === 'true' ? createGuardiaCobro({ pool }) : null
    }));
    return router;
  } catch (_) {
    diagnostic('INTERNO', 'NO_INICIALIZADO');
    return router;
  }
})();
const authorize = createAuthorization({ gatewayPort: readPort(env, 'GATEWAY_PORT', 4000),
  origins: readOrigins(env), diagnostic });
const app = createApp({ repository, authorize, diagnostic, interno });
const server = app.listen(port, '127.0.0.1', () => console.log(`Catálogo escuchando en 127.0.0.1:${port}`));
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { if (pool) pool.end().catch(() => { process.exitCode = 1; }); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
