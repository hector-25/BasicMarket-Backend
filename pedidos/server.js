'use strict';

const mysql = require('mysql2/promise');
const { readPort } = require('../config/port');
const { createAuthorization } = require('../catalogo/authorization');
const { createPedidosPool } = require('./database');
const { createRepository } = require('./repository');
const { createCatalogClient } = require('./catalogo-client');
const { createOrderCore } = require('./nucleo');
const { createReservasClient } = require('./reservas-client');
const { createOrderService } = require('./servicio');
const { createServiceAuth } = require('../interno/servicio');
const { readOrigins } = require('../config/origins');
const { createApp } = require('./app');
const { createCobroInterno } = require('./cobro-interno');
const { createGuardiaClient } = require('./guardia-client');

const env = process.env;
const gatewayPort = readPort(env, 'GATEWAY_PORT', 4000);
const port = readPort(env, 'PEDIDOS_PORT', 4003);
const pool = createPedidosPool(env, mysql.createPool);
const catalog = createCatalogClient({ gatewayPort });
const efectivo = env.PAGOS_EFECTIVO_CANDIDATO === 'true';
const core = pool ? createOrderCore({ pool, catalog, barreraCobro: efectivo }) : null;
// Sin pool, clave interna válida o componentes completos, las rutas de pedidos
// responden 503; el carrito mantiene su propio estado cerrado.
const orders = (() => {
  if (!pool) return null;
  try {
    const reservas = createReservasClient({
      gatewayPort,
      serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' })
    });
    return createOrderService({ core, reservas });
  } catch (_) { return null; }
})();
const pagos = (() => {
  if (!efectivo || !core) return null;
  try {
    const serviceAuth = createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pagos' });
    const guardia = createGuardiaClient({ gatewayPort, serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' }) });
    const comprobarEsquema = async () => {
      // Sin la vista de guardia (o sin permiso sobre ella) el cobro falla
      // cerrado; no se propaga el error de esquema ni se intenta compensar.
      try {
        const [rows] = await pool.execute("SELECT nombre FROM vista_guardia_cobro WHERE nombre='pedidos_guardia_cobro_bu'", []);
        return rows.length === 1;
      } catch (_) { return false; }
    };
    return { serviceAuth, service: createCobroInterno({ core, guardia, comprobarEsquema }) };
  } catch (_) { return null; }
})();
const app = createApp({ repository: pool ? createRepository(pool) : null, catalog, orders,
  configuracion: core,
  authorize: createAuthorization({ gatewayPort, origins: readOrigins(env) }),
  cobroInterno: pagos && pagos.service, pagosAuth: pagos && pagos.serviceAuth });
const server = app.listen(port, '127.0.0.1', () => console.log(`Pedidos escuchando en 127.0.0.1:${port}`));
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { if (pool) pool.end().catch(() => { process.exitCode = 1; }); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
