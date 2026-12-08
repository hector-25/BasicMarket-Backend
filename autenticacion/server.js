'use strict';

const { readPort } = require('../config/port');
const { createApp } = require('./app');
const { createMysqlAuthRuntime } = require('./mysql-runtime');
const { localModeEnabled, localClientIp, canonicalizeLocalIp } = require('./http/local-loopback');
const { createAuthorization } = require('../catalogo/authorization');
const { readOrigins } = require('../config/origins');
const { createServiceAuth } = require('../interno/servicio');

const port = readPort(process.env, 'AUTH_PORT', 4001);
// Solo el modo local expresamente habilitado puede componer el runtime real.
// Sin el interruptor, en producción o ante configuración inválida, falla cerrado.
let runtime = null;
if (localModeEnabled(process.env)) {
  try { runtime = createMysqlAuthRuntime(process.env, { canonicalizeIp: canonicalizeLocalIp }); }
  catch (_) { console.error('Autenticación local no disponible: revisa la configuración.'); }
  if (!runtime) console.error('[Auth RF-01] runtime no disponible: revisa la configuración local y las claves requeridas, sin mostrarlas.');
} else {
  console.warn('[Auth RF-01] runtime deshabilitado: verifica modo de desarrollo e interruptores locales.');
}
const interno = (() => {
  if (!runtime || !runtime.repartidoresInterno) return null;
  try {
    return {
      serviceAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'pedidos' }),
      repartidores: runtime.repartidoresInterno
    };
  } catch (_) { return null; }
})();
const app = createApp(undefined, runtime, runtime ? localClientIp : undefined,
  createAuthorization({ gatewayPort: readPort(process.env, 'GATEWAY_PORT', 4000), origins: readOrigins(process.env) }),
  interno);

const server = app.listen(port, '127.0.0.1', () => console.log(`Autenticación escuchando en 127.0.0.1:${port}`));
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close();
  if (runtime) runtime.close().catch(() => { process.exitCode = 1; });
  app.locals.database.close().catch(() => { process.exitCode = 1; });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
