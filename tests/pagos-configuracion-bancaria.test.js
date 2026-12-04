'use strict';

const request = require('supertest');
const { randomBytes } = require('node:crypto');
const { createConfiguracionBancaria } = require('../pagos/configuracion-bancaria');
const { createApp } = require('../pagos/app');
const { createApp: gatewayApp } = require('../gateway/app');
const { createPagosProxy } = require('../gateway/pagos-proxy');
const { createAuthorization } = require('../catalogo/authorization');

function setup() {
  let row = null; let role = 'administrador'; let failAudit = false; let pending; let audit = [];
  const conn = {
    beginTransaction: async () => { pending = row; },
    execute: jest.fn(async (sql, args) => {
      if (sql.startsWith('SELECT')) return [[...(row ? [row] : [])]];
      if (sql.startsWith('INSERT INTO configuracion')) { pending = { iv: args[0], tag: args[1], datos: args[2] }; return [{}]; }
      if (sql.startsWith('INSERT INTO auditoria')) { if (failAudit) throw new Error(); audit.push(args); return [{}]; }
      throw new Error();
    }),
    commit: async () => { row = pending; }, rollback: async () => {}, release: jest.fn(), destroy: jest.fn()
  };
  const pool = { getConnection: async () => conn };
  const store = createConfiguracionBancaria({ pool, key: randomBytes(32).toString('hex') });
  const origin = 'https://app.example.test'; const csrf = 'a'.repeat(43);
  const cookie = `bm_csrf=${csrf}; sesion=ficticia`;
  let payments;
  const fetchImpl = async (url, init) => {
    if (url.includes('/api/auth/session')) return { status: 200, json: async () => ({ usuario: { id: '1', rol: role } }) };
    let q = request(payments)[init.method.toLowerCase()](new URL(url).pathname);
    for (const [k, v] of Object.entries(init.headers || {})) q = q.set(k, v);
    if (init.body) q = q.send(JSON.parse(init.body));
    const r = await q; return { status: r.status, text: async () => r.text };
  };
  payments = createApp({ configuracionBancaria: store, authorize: createAuthorization({ fetchImpl, origins: [origin] }) });
  const proxy = createPagosProxy({ fetchImpl, origins: [origin], efectivoEnabled: false, configuracionBancariaEnabled: true });
  const gateway = gatewayApp(undefined, null, null, null, null, proxy);
  // Solo datos sintéticos generados, no corresponden a una cuenta real.
  const body = { banco: 'Ejemplo', titular: 'Prueba', tipoCuenta: 'ahorros', numeroCuenta: '0'.repeat(12), motivo: 'configuracion' };
  return { gateway, cookie, csrf, origin, body, conn, audit, row: () => row, role: (r) => { role = r; }, failAudit: () => { failAudit = true; } };
}
const path = '/api/pagos/configuracion-bancaria';
const put = (f, body = f.body) => request(f.gateway).put(path).set('Cookie', f.cookie).set('Origin', f.origin).set('x-csrf-token', f.csrf).send(body);

test('persiste cifrado y audita; cliente consulta y cajero no accede', async () => {
  const f = setup();
  await request(f.gateway).get(path).set('Cookie', f.cookie).expect(503);
  await put(f).expect(200);
  expect(f.row().datos.includes(Buffer.from(f.body.numeroCuenta))).toBe(false);
  expect(f.audit).toEqual([['1', 'configuracion']]);
  f.role('cliente');
  const read = await request(f.gateway).get(path).set('Cookie', f.cookie).expect(200);
  expect(read.body.configuracion.numeroCuenta).toBe(f.body.numeroCuenta);
  expect(read.headers['cache-control']).toBe('no-store');
  await put(f).expect(403);
  f.role('cajero'); await request(f.gateway).get(path).set('Cookie', f.cookie).expect(403);
});
test('requiere sesión, origen y csrf; valida cuerpo y no abre efectivo', async () => {
  const f = setup();
  await request(f.gateway).get(path).expect(401);
  await request(f.gateway).put(path).set('Cookie', f.cookie).send(f.body).expect(403);
  await put(f, { ...f.body, extra: true }).expect(400);
  await put(f, { ...f.body, tipoCuenta: 'otro' }).expect(400);
  await request(f.gateway).post('/api/pagos/efectivo').expect(503);
  expect(f.conn.execute).not.toHaveBeenCalled();
});
test('fallo de auditoría revierte y errores de dependencia no exponen datos', async () => {
  const f = setup(); await put(f).expect(200); const before = f.row(); f.failAudit();
  await put(f, { ...f.body, motivo: 'actualizar' }).expect(503);
  expect(f.row()).toBe(before);
});
test('rechaza claves inválidas', () => {
  expect(() => createConfiguracionBancaria({ pool: { getConnection() {} }, key: 'invalida' })).toThrow();
});
