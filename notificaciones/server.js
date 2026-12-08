'use strict';

const path = require('node:path');
const mysql = require('mysql2/promise');
const { readPort } = require('../config/port');
const { readOrigins } = require('../config/origins');
const { createServiceAuth } = require('../interno/servicio');
const { createAuthorization } = require('../catalogo/authorization');
const { createNotificacionesPool } = require('./database');
const { createNotificacionStore } = require('./store');
const { createNotificador } = require('./notificador');
const { createOutboxLocal } = require('./adaptadores/outbox-local');
const { createSmtpMailer } = require('./adaptadores/smtp');
const { plantillaAuth } = require('./plantillas');
const { createApp } = require('./app');

const env = process.env;
const port = readPort(env, 'NOTIFICACIONES_PORT', 4005);
const gatewayPort = readPort(env, 'GATEWAY_PORT', 4000);
const pool = createNotificacionesPool(env, mysql.createPool);

const runtime = (() => {
  if (!pool || env.NOTIFICACIONES_ENABLED !== 'true') return {};
  try {
    const file = env.NOTIFICACIONES_OUTBOX_FILE && env.NOTIFICACIONES_OUTBOX_FILE.trim()
      ? env.NOTIFICACIONES_OUTBOX_FILE
      : path.join(__dirname, '.local', 'outbox.jsonl');
    // Solo se compone el outbox local: no hay credenciales ni conexiones reales
    // de correo o WhatsApp en este MVP.
    const adapters = { email: createOutboxLocal({ file }), whatsapp: createOutboxLocal({ file }) };
        const store = createNotificacionStore(pool);
    return {
      store,
      notificador: createNotificador({ store, adapters }),
      serviceAuth: createServiceAuth({
        key: env.INTERNAL_SERVICE_KEY,
        service: 'pedidos'
      })
    };
  } catch (error) {
    console.error('Error inicializando Notificaciones:', error.message);
    return {};
  }
})();

// Correo real de Autenticación. Es independiente del outbox de pedidos: no usa
// la base de Notificaciones ni persiste códigos. Sin el flag, la ruta responde
// 503 y el modo simulado de Autenticación sigue siendo el único camino.
const correo = (() => {
  if (env.NOTIFICACIONES_ENABLED !== 'true' || env.NOTIFICACIONES_EMAIL_REAL !== 'true') return {};
  try {
    return {
      mailerAuth: createSmtpMailer({ env, nodemailer: require('nodemailer'), plantillaAuth }),
      authServiceAuth: createServiceAuth({ key: env.INTERNAL_SERVICE_KEY, service: 'auth' })
    };
  } catch (_) {
    console.error('Notificaciones: correo real deshabilitado');
    return {};
  }
})();

const app = createApp({
  ...runtime,
  ...correo,
  authorize: createAuthorization({ gatewayPort, origins: readOrigins(env) })
});
const server = app.listen(port, '127.0.0.1', () => console.log(`Notificaciones escuchando en 127.0.0.1:${port}`));
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(() => { if (pool) pool.end().catch(() => { process.exitCode = 1; }); });
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
