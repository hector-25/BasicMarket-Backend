'use strict';

const { readPort } = require('../config/port');
const { createApp } = require('./app');
const { createGatewayProxy } = require('./auth-proxy');
const { createCatalogProxy } = require('./catalogo-proxy');
const { createPedidosProxy } = require('./pedidos-proxy');
const { createInternoProxy } = require('./interno-proxy');
const { createServiceAuth } = require('../interno/servicio');
const { readOrigins } = require('../config/origins');
const { createPagosProxy } = require('./pagos-proxy');
const { createPagosInternoProxy } = require('./pagos-interno-proxy');
const { createAdminProxy } = require('./admin-proxy');
const { createDashboard } = require('./dashboard');
const { createAuthorization } = require('../catalogo/authorization');
const { readGatewayHosts, listenGateway } = require('./listeners');

const port = readPort(process.env, 'GATEWAY_PORT', 4000);
const hosts = readGatewayHosts(process.env);
// El Gateway no accede a MySQL: solo reenvía a Autenticación cuando el MVP
// está habilitado explícitamente. Sin el interruptor, responde 503.
const proxy = process.env.AUTH_RF01_ENABLED === 'true' ? createGatewayProxy({ env: process.env }) : null;
const catalogProxy = process.env.CATALOGO_ENABLED === 'true' ? createCatalogProxy({
  port: readPort(process.env, 'CATALOGO_PORT', 4002), gatewayPort: port,
  origins: readOrigins(process.env)
}) : null;
const pedidosProxy = process.env.PEDIDOS_ENABLED === 'true' ? createPedidosProxy({
  port: readPort(process.env, 'PEDIDOS_PORT', 4003), gatewayPort: port,
  origins: readOrigins(process.env)
}) : null;
// Sin clave interna válida, la puerta de reservas queda cerrada (503).
const internoProxy = (() => {
  if (process.env.PEDIDOS_ENABLED !== 'true' || process.env.CATALOGO_ENABLED !== 'true') return null;
  try {
    return createInternoProxy({
      port: readPort(process.env, 'CATALOGO_PORT', 4002),
      serviceAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pedidos' })
    });
  } catch (_) { return null; }
})();
const pagos = (() => {
  const efectivoEnabled = process.env.PAGOS_EFECTIVO_CANDIDATO === 'true';
  const configuracionBancariaEnabled = process.env.PAGOS_CONFIGURACION_BANCARIA_ENABLED === 'true';
  const transferenciaEnabled = process.env.PAGOS_TRANSFERENCIA_CANDIDATO === 'true';
  const resumenEnabled = process.env.PAGOS_RESUMEN_ENABLED === 'true';
  if (!efectivoEnabled && !configuracionBancariaEnabled && !transferenciaEnabled && !resumenEnabled) return null;
  try {
    return {
      publico: createPagosProxy({ port: readPort(process.env, 'PAGOS_PORT', 4004), gatewayPort: port, origins: readOrigins(process.env), efectivoEnabled, configuracionBancariaEnabled, transferenciaEnabled, resumenEnabled }),
      interno: efectivoEnabled ? createPagosInternoProxy({ port: readPort(process.env, 'PEDIDOS_PORT', 4003), serviceAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pagos' }) }) : null
    };
  } catch (_) { return null; }
})();
const adminProxy = process.env.AUTH_RF01_ENABLED === 'true' ? createAdminProxy({
  port: readPort(process.env, 'AUTH_PORT', 4001), gatewayPort: port, origins: readOrigins(process.env)
}) : null;
const dashboardProxy = (() => {
  if (!proxy) return null;
  const authorize = createAuthorization({ gatewayPort: port, origins: readOrigins(process.env) })(['administrador']);
  const dashboard = createDashboard({ gatewayPort: port });
  return (req, res, next) => authorize(req, res, () => dashboard(req, res, next));
})();
const app = createApp(undefined, proxy, catalogProxy, pedidosProxy, internoProxy, pagos && pagos.publico, pagos && pagos.interno, adminProxy, dashboardProxy);

let stopping = false;
let listeners;
function shutdown() {
  stopping = true;
  if (listeners) void listeners.close();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
listenGateway(app, port, hosts).then((result) => {
  listeners = result;
  if (stopping) return listeners.close();
  for (const host of hosts) console.log(`Gateway escuchando en ${host}:${port}`);
}).catch((error) => {
  console.error(`No se pudo iniciar Gateway: ${error.message}`);
  process.exitCode = 1;
});
