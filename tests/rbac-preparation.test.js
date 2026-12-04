'use strict';
const express = require('express');
const request = require('supertest');
const { createRbacPreparation } = require('../gateway/rbac-preparation');
const { createSessionManager } = require('../autenticacion/services/session-manager');

test('RBAC comprueba sesión por solicitud y niega rol, revocación y caída', async () => {
  const check = jest.fn();
  const app = express();
  app.get('/test', createRbacPreparation({ check, roles: ['administrador'] }), (req, res) => res.json(req.auth));
  expect((await request(app).get('/test')).status).toBe(401);
  check.mockResolvedValueOnce({ ok: true, sessionId: 'sesion', user: { id: '1', rol: 'cajero' } });
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(403);
  check.mockResolvedValueOnce({ ok: false });
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(401);
  check.mockRejectedValueOnce(new Error('fallo'));
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(503);
  check.mockResolvedValueOnce({ ok: true, sessionId: 'sesion', user: { id: '1', rol: 'administrador' } });
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(200);
  expect(check).toHaveBeenCalledTimes(4);
});

test('adapta check existente y rechaza la sesión revocada en la siguiente petición', async () => {
  let active = true;
  const sessions = {
    createSession: jest.fn(), issueRenewal: jest.fn(), consumeRenewal: jest.fn(),
    revokeSession: async () => { active = false; },
    findActiveSession: async () => active ? { sessionId: 'sesion', expiraEn: new Date('2030-01-01T00:00:00Z'), user: { id: '1', rol: 'administrador', habilitado: true, verificado: true } } : null
  };
  const manager = createSessionManager({ sessions, tokens: { sign: jest.fn(), verify: () => ({ sub: '1', sid: 'sesion' }) }, now: () => new Date('2029-01-01T00:00:00Z') });
  const app = express();
  app.get('/test', createRbacPreparation({ check: manager.check, roles: ['administrador'] }), (req, res) => res.sendStatus(204));
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(204);
  expect(await manager.revoke('sesion')).toEqual({ ok: true });
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(401);
});

test('rechaza identificadores numéricos imprecisos y no permite mutar roles conocidos', async () => {
  const app = express();
  let rolesRecibidos;
  const check = async (_, context) => {
    rolesRecibidos = context.roles;
    return { ok: true, sessionId: 'sesion', user: { id: Number.MAX_SAFE_INTEGER + 1, rol: 'administrador' } };
  };
  app.get('/test', createRbacPreparation({ check, roles: ['administrador'] }), (req, res) => res.sendStatus(204));
  expect((await request(app).get('/test').set('Authorization', 'Bearer prueba')).status).toBe(401);
  expect(Object.isFrozen(rolesRecibidos)).toBe(true);
  expect(() => rolesRecibidos.push('otro')).toThrow();
});
