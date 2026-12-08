'use strict';

const { readPort } = require('../config/port');
const { readOrigins } = require('../config/origins');
const { createAuthorization } = require('../catalogo/authorization');
const { createApp } = require('./app');
const mysql = require('mysql2/promise');
const { createReportesPool } = require('./database');
const { createAuditoria } = require('./auditoria');
const { createServiceAuth } = require('../interno/servicio');
const { createFuentes } = require('./fuentes');
const { createAgregador } = require('./agregador');

const gatewayPort = readPort(process.env, 'GATEWAY_PORT', 4000);
const pool = createReportesPool(process.env, mysql.createPool);
const reportes = (() => { if (!pool || process.env.REPORTES_ENABLED !== 'true') return null; try { return createAgregador({ fuentes: createFuentes({ gatewayPort, serviceAuth: createServiceAuth({ key: process.env.INTERNAL_SERVICE_KEY, service: 'reportes' }) }) }); } catch (_) { return null; } })();
const app = createApp({ authorize: createAuthorization({ gatewayPort, origins: readOrigins(process.env) }), reportes, auditoria: pool ? createAuditoria(pool) : null });
const server = app.listen(readPort(process.env, 'REPORTES_PORT', 4006), '127.0.0.1', () => console.log('Reportes escuchando en loopback'));
function shutdown() { server.close(() => { if (pool) pool.end().catch(() => { process.exitCode = 1; }); }); }
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
