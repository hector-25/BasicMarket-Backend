'use strict';

const { readPort } = require('../config/port');
const { createApp } = require('./app');
const mysql = require('mysql2/promise');
const { createPagosPool } = require('./database');
const { createIntentStore } = require('./adaptadores/mysql-intentos');
const { createResumenPagos } = require('./adaptadores/mysql-resumen');
const { createPedidosCobroClient } = require('./pedidos-client');
const { createEfectivo } = require('./efectivo');
const { createConfiguracionBancaria } = require('./configuracion-bancaria');
const { createServiceAuth } = require('../interno/servicio');
const { createAuthorization } = require('../catalogo/authorization');
const { readOrigins } = require('../config/origins');

const port = readPort(process.env, 'PAGOS_PORT', 4004);
const env = process.env;
const pool = createPagosPool(env, mysql.createPool);
const efectivo = (() => {
  if (!pool || env.PAGOS_EFECTIVO_CANDIDATO !== 'true') return null;
  try {
    const pedidos = createPedidosCobroClient({ gatewayPort: readPort(env, 'GATEWAY_PORT', 4000), serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pagos' }) });
    return createEfectivo({ pedidos, store: createIntentStore({ pool }) });
  } catch (_) { return null; }
})();
const configuracionBancaria = (() => {
  if (!pool || env.PAGOS_CONFIGURACION_BANCARIA_ENABLED !== 'true') return null;
  try { return createConfiguracionBancaria({ pool, key: env.PAGOS_CONFIGURACION_BANCARIA_KEY }); } catch (_) { return null; }
})();
const authorize = createAuthorization({ gatewayPort: readPort(env, 'GATEWAY_PORT', 4000), origins: readOrigins(env) });
const resumen = pool && env.PAGOS_RESUMEN_ENABLED === 'true' ? createResumenPagos({ pool }) : null;
const server = createApp({ efectivo, configuracionBancaria, resumen, authorize }).listen(port, '127.0.0.1', () => console.log(`Pagos escuchando en 127.0.0.1:${port}`));
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { if (pool) pool.end().catch(() => { process.exitCode = 1; }); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
