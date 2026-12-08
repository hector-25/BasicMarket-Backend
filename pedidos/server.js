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
const { createCajaRf09 } = require('./caja-rf09');
const { createCotizacionPresencial } = require('./venta-presencial-cotizacion');
const { createCatalogoPresencialClient } = require('./catalogo-presencial-client');
const { createGuardiaVentaPresencial } = require('./guardia-venta-presencial');
const { createGuardiaVentaStore } = require('./guardia-venta-store');
const { createPreflightRf09 } = require('./preflight-rf09');
const { createVentaPreparacionStore } = require('./venta-presencial-store');
const { createVentaFasesStore } = require('./venta-presencial-fases-store');
const { createPreparacionVenta } = require('./venta-presencial-preparacion');
const { createReservaVentaPresencial } = require('./reserva-venta-presencial');
const { createPagosPresencialClient } = require('./pagos-presencial-client');
const { createOrquestadorVentaPresencial } = require('./orquestador-venta-presencial');
const { createReconciliarVentaPresencial } = require('./reconciliar-venta-presencial');
const { createRepartidorClient } = require('./repartidor-client');
const { createNotificacionesClient } = require('./notificaciones-client');
const { createReporteInterno } = require('./reporte-interno');
const { createCotizacionClienteStore } = require('./cotizacion-cliente-store');
const { createCotizacionConVigenciaServidor } = require('./cotizacion-cliente-persistida');
const { cierreCandidato } = require('./bloqueo-carrito-config');

const env = process.env;
const gatewayPort = readPort(env, 'GATEWAY_PORT', 4000);
const port = readPort(env, 'PEDIDOS_PORT', 4003);
const pool = createPedidosPool(env, mysql.createPool);
const catalog = createCatalogClient({ gatewayPort });
const efectivo = env.PAGOS_EFECTIVO_CANDIDATO === 'true';
const repartidorRf11 = env.RF11_REPARTIDORES_CANDIDATA === 'true';
// El protocolo todavía carece de finalización y reconciliación seguras. Ante
// una activación explícita cerramos el carrito y la compra, nunca arrancamos
// parcialmente con el marcador capaz de dejar clientes bloqueados.
const bloqueoCarritoSolicitado = cierreCandidato(env);
if (bloqueoCarritoSolicitado) console.error('Pedidos: bloqueo de carrito candidato incompleto; carrito y pedidos cerrados');
const core = pool ? createOrderCore({ pool, catalog, barreraCobro: efectivo, repartidores: repartidorRf11 }) : null;
const cotizacionCliente = (() => {
  if (!core || env.RF03_COTIZACION_CLIENTE_CANDIDATA !== 'true') return null;
  try {
    const valor = env.RF03_COTIZACION_VIGENCIA_MS;
    if (valor !== undefined && !/^[1-9][0-9]*$/.test(valor)) throw new Error('Vigencia inválida');
    const vigenciaMs = valor === undefined ? 300000 : Number(valor);
    return createCotizacionConVigenciaServidor({ core, store: createCotizacionClienteStore({ pool }), vigenciaMs });
  } catch (_) {
    console.error('Pedidos: cotización de cliente deshabilitada por configuración inválida');
    return null;
  }
})();
// Sin pool, clave interna válida o componentes completos, las rutas de pedidos
// responden 503; el carrito mantiene su propio estado cerrado.
const orders = (() => {
  if (!pool || bloqueoCarritoSolicitado) return null;
  try {
    const serviceAuth = createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' });
    const reservas = createReservasClient({ gatewayPort, serviceAuth });
    const repartidorClient = repartidorRf11 ? createRepartidorClient({ gatewayPort, serviceAuth }) : null;
    const notificador = env.NOTIFICACIONES_ENABLED === 'true' ? createNotificacionesClient({ gatewayPort, serviceAuth }) : null;
    return createOrderService({ core, reservas, notificador, repartidorClient });
  } catch (error) {
    // No se arranca degradado en silencio: sin esta composición las rutas de
    // pedidos responderían 503 y el operador debe verlo en la consola.
    console.error(`Pedidos: servicio de pedidos deshabilitado (${error.message})`);
    return null;
  }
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
  } catch (error) {
    console.error(`Pedidos: barrera de cobro deshabilitada (${error.message})`);
    return null;
  }
})();
const guardiaPresencialAuth = (() => {
  if (env.RF09_CAJA_CANDIDATA !== 'true' || env.PAGOS_PRESENCIAL_CANDIDATO !== 'true') return null;
  try { return createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pagos' }); } catch (_) { return null; }
})();
const guardiaPresencial = (() => {
  if (!pool || !guardiaPresencialAuth) return null;
  try {
    const catalogo = createCatalogoPresencialClient({ gatewayPort, serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' }) });
    return createGuardiaVentaPresencial({ store: createGuardiaVentaStore({ pool }), catalogo, preflight: createPreflightRf09({ pool }) });
  } catch (_) { return null; }
})();
const ventaPresencial = (() => {
  if (!pool || !guardiaPresencial || env.CATALOGO_VENTA_PRESENCIAL_CANDIDATA !== 'true') return null;
  try {
    const serviceAuth = createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'pedidos' });
    const preflight = createPreflightRf09({ pool });
    const fases = createVentaFasesStore({ pool });
    const orquestador = createOrquestadorVentaPresencial({
      preparar: createPreparacionVenta({ cotizar: createCotizacionPresencial({ catalog }), store: createVentaPreparacionStore({ pool }) }),
      store: fases,
      reservas: createReservaVentaPresencial({ reservas: createReservasClient({ gatewayPort, serviceAuth }) }),
      catalogo: createCatalogoPresencialClient({ gatewayPort, serviceAuth }),
      pagos: createPagosPresencialClient({ gatewayPort, serviceAuth })
    });
    const comprobar = async () => {
      if (await preflight() !== true) throw Object.assign(new Error('No disponible'), { code: 'INCIERTO' });
    };
    return {
      avanzar: async (actor, input) => { await comprobar(); return orquestador.avanzar(actor, input); },
      reconciliar: createReconciliarVentaPresencial({ fases, orquestador, preflight })
    };
  } catch (_) { return null; }
})();
const app = createApp({ repository: pool && !bloqueoCarritoSolicitado ? createRepository(pool) : null, catalog, orders,
  reporteInterno: (() => { if (!pool || env.REPORTES_ENABLED !== 'true') return null; try { return createReporteInterno({ pool, serviceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'reportes' }) }); } catch (_) { return null; } })(),
  configuracion: core, cotizacionCliente,
  cajaRf09: pool && env.RF09_CAJA_CANDIDATA === 'true' ? createCajaRf09({ pool }) : null,
  cotizacionPresencial: env.RF09_CAJA_CANDIDATA === 'true' ? createCotizacionPresencial({ catalog }) : null,
  guardiaPresencialAuth,
  guardiaPresencial,
  ventaPresencial,
  repartidorRf11,
  authorize: createAuthorization({ gatewayPort, origins: readOrigins(env) }),
  cobroInterno: pagos && pagos.service, pagosAuth: pagos && pagos.serviceAuth });
const server = app.listen(port, '127.0.0.1', () => console.log(`Pedidos escuchando en 127.0.0.1:${port}`));
console.log(`Pedidos flags: efectivo=${efectivo ? 'on' : 'off'} repartidores=${repartidorRf11 ? 'on' : 'off'} notificaciones=${env.NOTIFICACIONES_ENABLED === 'true' ? 'on' : 'off'}`);
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { if (pool) pool.end().catch(() => { process.exitCode = 1; }); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
