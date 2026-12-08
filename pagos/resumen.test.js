'use strict';

const request = require('supertest');
const { createApp } = require('./app');
const { createResumenPagos } = require('./adaptadores/mysql-resumen');
const { createPagosPool } = require('./database');
const { createAuthorization } = require('../catalogo/authorization');

const path = '/api/pagos/resumen';
function setup({ total = '42', role = 'administrador', status = 200, execute } = {}) {
  const pool = { execute: execute || jest.fn(async () => [[{ total }]]) };
  const fetchImpl = jest.fn(async () => ({ status, json: async () => ({ usuario: { id: '1', rol: role } }) }));
  const app = createApp({ resumen: createResumenPagos({ pool }), authorize: createAuthorization({ fetchImpl }) });
  return { app, pool, fetchImpl };
}

test('cuenta ambas fuentes y solo expone el entero', async () => {
  const { app, pool } = setup();
  const response = await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200);
  expect(response.body).toEqual({ pagosConfirmados: 42 });
  expect(response.headers['cache-control']).toBe('no-store');
  expect(pool.execute).toHaveBeenCalledWith("SELECT CAST((SELECT COUNT(*) FROM intento_pago WHERE estado = 'pagado') + (SELECT COUNT(*) FROM pago_presencial WHERE estado = 'pagado') AS CHAR) AS total");
});

test('con histórico presencial cuenta ambas fuentes confirmadas en una sola consulta', async () => {
  const { app, pool } = setup({ total: '45' });
  expect((await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200)).body).toEqual({ pagosConfirmados: 45 });
  expect(pool.execute).toHaveBeenCalledWith("SELECT CAST((SELECT COUNT(*) FROM intento_pago WHERE estado = 'pagado') + (SELECT COUNT(*) FROM pago_presencial WHERE estado = 'pagado') AS CHAR) AS total");
});

const missingTable = (name) => Object.assign(new Error(`Table 'basicmarket_pagos_mvp.${name}' doesn't exist`), { code: 'ER_NO_SUCH_TABLE' });

test('sin migración 005 conserva el conteo RF-05 solo si no hay auditoría presencial', async () => {
  const execute = jest.fn()
    .mockRejectedValueOnce(missingTable('pago_presencial'))
    .mockResolvedValueOnce([[{ total: '0' }]])
    .mockResolvedValueOnce([[{ total: '42' }]]);
  const { app } = setup({ execute });
  expect((await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200)).body).toEqual({ pagosConfirmados: 42 });
  expect(execute.mock.calls.map(([sql]) => sql)).toEqual([expect.stringContaining('pago_presencial'), expect.stringContaining('auditoria_pago_presencial'), expect.stringContaining('FROM intento_pago')]);
});

test('migración 005 ausente por completo mantiene el conteo RF-05', async () => {
  const execute = jest.fn()
    .mockRejectedValueOnce(missingTable('pago_presencial'))
    .mockRejectedValueOnce(missingTable('auditoria_pago_presencial'))
    .mockResolvedValueOnce([[{ total: '7' }]]);
  const { app } = setup({ execute });
  expect((await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200)).body).toEqual({ pagosConfirmados: 7 });
});

test('histórico presencial con tabla principal ausente no sustituye el conteo por una cifra parcial', async () => {
  const execute = jest.fn()
    .mockRejectedValueOnce(missingTable('pago_presencial'))
    .mockResolvedValueOnce([[{ total: '3' }]]);
  const { app } = setup({ execute });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
  expect(execute).toHaveBeenCalledTimes(2);
});

test('auditoría presencial sin permiso falla cerrado sin conteo parcial', async () => {
  const execute = jest.fn()
    .mockRejectedValueOnce(missingTable('pago_presencial'))
    .mockRejectedValueOnce(Object.assign(new Error('denegado'), { code: 'ER_TABLEACCESS_DENIED_ERROR' }));
  const { app } = setup({ execute });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
});

test('tabla principal de RF-05 ausente falla cerrado sin fallback', async () => {
  const execute = jest.fn().mockRejectedValueOnce(missingTable('intento_pago'));
  const { app } = setup({ execute });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
  expect(execute).toHaveBeenCalledTimes(1);
});

test('el histórico permanece incluido al cerrar nuevas ventas', async () => {
  const pool = { execute: jest.fn(async () => [[{ total: '45' }]]) };
  const anterior = process.env.PAGOS_PRESENCIAL_CANDIDATO;
  try {
    for (const flag of ['true', 'false']) {
      process.env.PAGOS_PRESENCIAL_CANDIDATO = flag;
      await expect(createResumenPagos({ pool }).contarConfirmados()).resolves.toBe(45);
    }
  } finally {
    if (anterior === undefined) delete process.env.PAGOS_PRESENCIAL_CANDIDATO;
    else process.env.PAGOS_PRESENCIAL_CANDIDATO = anterior;
  }
  expect(pool.execute).toHaveBeenCalledTimes(2);
  for (const [sql] of pool.execute.mock.calls) expect(sql).toContain('FROM pago_presencial');
});

test.each(['ER_NO_SUCH_TABLE', 'ER_TABLEACCESS_DENIED_ERROR', 'PROTOCOL_CONNECTION_LOST'])('resumen falla cerrado ante %s', async (code) => {
  const pool = { execute: jest.fn(async () => { throw Object.assign(new Error('fallo'), { code }); }) };
  const resumen = createResumenPagos({ pool });
  const authorize = () => (req, res, next) => next();
  await request(createApp({ resumen, authorize })).get(path).expect(503, { error: 'Servicio no disponible' });
  expect(pool.execute).toHaveBeenCalledTimes(1);
});

test('cero solo se devuelve tras consulta exitosa', async () => {
  const { app } = setup({ total: '0' });
  expect((await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(200)).body).toEqual({ pagosConfirmados: 0 });
});

test.each(['cliente', 'cajero', 'repartidor'])('deniega rol %s', async (role) => {
  const { app, pool } = setup({ role });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(403);
  expect(pool.execute).not.toHaveBeenCalled();
});

test('sin sesión o sin dependencia de sesión falla cerrado', async () => {
  const { app, pool } = setup({ status: 503 });
  await request(app).get(path).expect(401);
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503);
  expect(pool.execute).not.toHaveBeenCalled();
});

test.each([null, '', '-1', '1.5', '01', '9007199254740992'])('rechaza conteo inválido %s', async (total) => {
  const { app } = setup({ total });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
});

test('falla de esquema o pool no filtra detalles y libera rutas financieras', async () => {
  const { app } = setup({ execute: jest.fn(async () => { throw new Error('detalle sensible'); }) });
  await request(app).get(path).set('Cookie', 'sesion=ficticia').expect(503, { error: 'Servicio no disponible' });
  await request(app).post('/api/pagos/efectivo').expect(503);
  await request(app).post('/api/pagos/transferencia').expect(503);
  await request(createApp()).get(path).expect(503);
  expect(() => createResumenPagos()).toThrow();
});

test('flag propio crea pool solo con configuración válida sin activar efectivo', () => {
  const createPool = jest.fn(() => ({ execute: jest.fn() }));
  const env = { NODE_ENV: 'development', PAGOS_DB_HOST: '127.0.0.1', PAGOS_DB_USER: 'usuario_ficticio', PAGOS_DB_PASSWORD: 'valor_ficticio', PAGOS_RESUMEN_ENABLED: 'true' };
  expect(createPagosPool(env, createPool)).toBeTruthy();
  expect(createPool.mock.calls[0][0].database).toBe('basicmarket_pagos_mvp');
  expect(createPagosPool({ ...env, PAGOS_RESUMEN_ENABLED: 'false' }, createPool)).toBeNull();
  expect(createPagosPool({ ...env, PAGOS_DB_HOST: 'otro' }, createPool)).toBeNull();
  expect(createPagosPool({ ...env, PAGOS_DB_PASSWORD: '' }, createPool)).toBeNull();
});
