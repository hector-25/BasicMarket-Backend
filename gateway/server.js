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
const { createRf09InternoProxy } = require('./rf09-interno-proxy');
const { createAuthInternoProxy } = require('./auth-interno-proxy');
const { createNotificacionesProxy, createNotificacionesInternoProxy } = require('./notificaciones-proxy');
const { createReportesProxy } = require('./reportes-proxy');
const { createReportesInternoProxy } = require('./reportes-interno-proxy');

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
  origins: readOrigins(process.env), cajaRf09Enabled: process.env.RF09_CAJA_CANDIDATA === 'true',
  repartidorRf11Enabled: process.env.RF11_REPARTIDORES_CANDIDATA === 'true'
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
const rf09InternoProxy = (() => {
  if (process.env.RF09_CAJA_CANDIDATA !== 'true' || process.env.PAGOS_PRESENCIAL_CANDIDATO !== 'true') return null;
  try { return createRf09InternoProxy({ pedidosPort: readPort(process.env, 'PEDIDOS_PORT', 4003), pagosPort: readPort(process.env, 'PAGOS_PORT', 4004), catalogoPort: readPort(process.env, 'CATALOGO_PORT', 4002),
    pedidosAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pedidos' }),
    pagosAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pagos' }),
    catalogoAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'catalogo' }) }); } catch (_) { return null; }
})();
// RF-11: Pedidos pregunta a Auth si una cuenta es repartidor habilitado.
const authInternoProxy = (() => {
  if (process.env.AUTH_RF01_ENABLED !== 'true' || process.env.RF11_REPARTIDORES_CANDIDATA !== 'true') return null;
  try {
    return createAuthInternoProxy({ port: readPort(process.env, 'AUTH_PORT', 4001),
      serviceAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pedidos' }) });
  } catch (error) {
    console.error(`Gateway: puerta interna de repartidores deshabilitada (${error.message})`);
    return null;
  }
})();
const notificaciones = (() => {
  if (process.env.NOTIFICACIONES_ENABLED !== 'true') return null;
  try {
    const serviceAuth = createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pedidos' });
    let authServiceAuth = null;
    try {
      authServiceAuth = createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'auth' });
    } catch (_) { authServiceAuth = null; }
    return {
      publico: createNotificacionesProxy({ port: readPort(process.env, 'NOTIFICACIONES_PORT', 4005), gatewayPort: port, origins: readOrigins(process.env) }),
      interno: createNotificacionesInternoProxy({ port: readPort(process.env, 'NOTIFICACIONES_PORT', 4005), serviceAuth, authServiceAuth })
    };
  } catch (error) {
    console.error(`Gateway: notificaciones deshabilitadas (${error.message})`);
    return null;
  }
})();
const reportesInternoProxy = (() => {
  if (process.env.REPORTES_ENABLED !== 'true' || process.env.CATALOGO_ENABLED !== 'true') return null;
  try { return createReportesInternoProxy({ catalogoPort: readPort(process.env, 'CATALOGO_PORT', 4002), pagosPort: readPort(process.env, 'PAGOS_PORT', 4004), pedidosPort: readPort(process.env, 'PEDIDOS_PORT', 4003), serviceAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'reportes' }) }); }
  catch (_) { return null; }
})();
const app = createApp(undefined, proxy, catalogProxy, pedidosProxy, internoProxy, pagos && pagos.publico, pagos && pagos.interno, adminProxy, dashboardProxy, rf09InternoProxy,
  authInternoProxy, notificaciones && notificaciones.publico, notificaciones && notificaciones.interno,
  process.env.REPORTES_ENABLED === 'true' ? createReportesProxy({ port: readPort(process.env, 'REPORTES_PORT', 4006), gatewayPort: port, origins: readOrigins(process.env) }) : null, reportesInternoProxy);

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
