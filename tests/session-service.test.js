'use strict';

const { createSessionService } = require('../autenticacion/services/session-service');
const { createSessionAccessToken } = require('../autenticacion/services/access-token');

const SID = 'a'.repeat(32);
const KEY = Buffer.alloc(32, 7);

function tokens(nowMs) {
  return createSessionAccessToken({ key: KEY, issuer: 'basicmarket-auth', audience: 'basicmarket-web', now: () => nowMs });
}

function fakeSessions(overrides = {}) {
  const now = new Date();
  const expiraEn = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  return {
    createSession: jest.fn().mockResolvedValue({ sessionId: SID, creadaEn: now, expiraEn }),
    issueRenewal: jest.fn().mockResolvedValue({ secret: 'r'.repeat(43), expiraEn }),
    findActiveSession: jest.fn().mockResolvedValue({
      sessionId: SID, usuarioId: '7', expiraEn,
      user: { id: '7', habilitado: true, verificado: true, rol: 'administrador' }
    }),
    revokeSession: jest.fn().mockResolvedValue({ revoked: true }),
    consumeRenewal: jest.fn().mockResolvedValue({ ok: true, sessionId: SID }),
    ...overrides
  };
}

describe('servicio de sesión del MVP', () => {
  it('emite token ligado a la sesión y usuario autorizado', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const service = createSessionService({ sessions, tokens: tokens(now) });
    const result = await service.issue({ id: '7', rol: 'cajero', habilitado: true, verificado: true });
    expect(result.token.split('.')).toHaveLength(3);
    expect(result.refreshToken).toBe('r'.repeat(43));
    expect(sessions.createSession).toHaveBeenCalledWith(expect.objectContaining({ usuarioId: '7' }));
    expect(sessions.issueRenewal).toHaveBeenCalledWith({ sessionId: SID });
  });

  it.each([
    [{ id: '7', rol: 'desconocido', habilitado: true, verificado: true }],
    [{ id: '7', rol: 'administrador', habilitado: false, verificado: true }],
    [{ id: '7', rol: 'administrador', habilitado: true, verificado: false }],
    [{ id: '0', rol: 'administrador', habilitado: true, verificado: true }]
  ])('rechaza usuario no autorizado %j', async (user) => {
    const service = createSessionService({ sessions: fakeSessions(), tokens: tokens(Date.now()) });
    await expect(service.issue(user)).rejects.toThrow();
  });

  it('revoca la sesión si falla la emisión de la renovación', async () => {
    const sessions = fakeSessions({ issueRenewal: jest.fn().mockRejectedValue(new Error('fallo')) });
    const service = createSessionService({ sessions, tokens: tokens(Date.now()) });
    await expect(service.issue({ id: '7', rol: 'administrador', habilitado: true, verificado: true })).rejects.toThrow();
    expect(sessions.revokeSession).toHaveBeenCalledWith(SID);
  });

  it('verifica token y estado real de la sesión', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const service = createSessionService({ sessions, tokens: tokens(now) });
    const issued = await service.issue({ id: '7', rol: 'administrador', habilitado: true, verificado: true });
    const active = await service.check(issued.token);
    expect(active).toEqual(expect.objectContaining({ sessionId: SID, user: expect.objectContaining({ rol: 'administrador' }) }));
  });

  it('verifica cliente activo y rechaza al perder verificación', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const active = await sessions.findActiveSession(SID);
    active.user.rol = 'cliente';
    const service = createSessionService({ sessions, tokens: tokens(now) });
    const issued = await service.issue({ id: '7', rol: 'cliente', habilitado: true, verificado: true });
    expect((await service.check(issued.token)).user.rol).toBe('cliente');
    active.user.verificado = false;
    expect(await service.check(issued.token)).toBeNull();
  });

  it('candidato permite solo cliente habilitado no verificado en sesión y renovación', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const active = await sessions.findActiveSession(SID);
    active.user.rol = 'cliente';
    active.user.verificado = false;
    const rotation = { rotate: jest.fn().mockResolvedValue({ ok: true, sessionId: SID,
      userId: '7', role: 'cliente', expiresAt: active.expiraEn, renewal: 's'.repeat(43) }) };
    const service = createSessionService({ sessions, rotation, tokens: tokens(now), permitirClienteNoVerificado: true });
    const issued = await service.issue(active.user);
    expect((await service.check(issued.token)).user.rol).toBe('cliente');
    expect((await service.renew('r'.repeat(43))).user.rol).toBe('cliente');
    active.user.habilitado = false;
    expect(await service.check(issued.token)).toBeNull();
    expect((await service.renew('r'.repeat(43))).ok).toBe(false);
  });

  it.each(['administrador', 'cajero', 'repartidor'])('candidato no permite personal %s no verificado', async (rol) => {
    const service = createSessionService({ sessions: fakeSessions(), tokens: tokens(Date.now()), permitirClienteNoVerificado: true });
    await expect(service.issue({ id: '7', rol, habilitado: true, verificado: false })).rejects.toThrow();
  });

  it('candidato rechaza verificación ausente o activación no booleana', async () => {
    const user = { id: '7', rol: 'cliente', habilitado: true, verificado: false };
    const closed = createSessionService({ sessions: fakeSessions(), tokens: tokens(Date.now()), permitirClienteNoVerificado: 'true' });
    await expect(closed.issue(user)).rejects.toThrow();
    const candidate = createSessionService({ sessions: fakeSessions(), tokens: tokens(Date.now()), permitirClienteNoVerificado: true });
    await expect(candidate.issue({ ...user, verificado: undefined })).rejects.toThrow();
  });

  it('comprueba y renueva sesión de repartidor, y la rechaza al deshabilitarlo', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const active = await sessions.findActiveSession(SID);
    active.user.rol = 'repartidor';
    const rotation = { rotate: jest.fn().mockResolvedValue({ ok: true, sessionId: SID,
      userId: '7', role: 'repartidor', expiresAt: active.expiraEn, renewal: 's'.repeat(43) }) };
    const service = createSessionService({ sessions, rotation, tokens: tokens(now) });
    const issued = await service.issue({ id: '7', rol: 'repartidor', habilitado: true, verificado: true });
    expect((await service.check(issued.token)).user.rol).toBe('repartidor');
    expect((await service.renew('r'.repeat(43))).user.rol).toBe('repartidor');
    active.user.habilitado = false;
    expect(await service.check(issued.token)).toBeNull();
    expect((await service.renew('r'.repeat(43))).ok).toBe(false);
  });

  it('rechaza token manipulado o sesión revocada', async () => {
    const now = Date.now();
    const service = createSessionService({ sessions: fakeSessions(), tokens: tokens(now) });
    const issued = await service.issue({ id: '7', rol: 'administrador', habilitado: true, verificado: true });
    expect(await service.check(`${issued.token}x`)).toBeNull();
    const revoked = createSessionService({ sessions: fakeSessions({ findActiveSession: jest.fn().mockResolvedValue(null) }), tokens: tokens(now) });
    expect(await revoked.check(issued.token)).toBeNull();
  });

  it('rechaza un token cuya expiración supera la sesión', async () => {
    const now = Date.now();
    const shortEnd = new Date(now + 60 * 1000);
    const longToken = tokens(now).signForSession('7', SID, new Date(now + 8 * 60 * 60 * 1000));
    const sessions = fakeSessions({
      findActiveSession: jest.fn().mockResolvedValue({
        sessionId: SID, usuarioId: '7', expiraEn: shortEnd,
        user: { id: '7', habilitado: true, verificado: true, rol: 'administrador' }
      })
    });
    const service = createSessionService({ sessions, tokens: tokens(now) });
    expect(await service.check(longToken)).toBeNull();
  });

  it('renueva solo si la sesión sigue vigente y autorizada', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const expiry = (await sessions.findActiveSession(SID)).expiraEn;
    const rotation = { rotate: jest.fn().mockResolvedValue({ ok: true, sessionId: SID,
      userId: '7', role: 'administrador', expiresAt: expiry, renewal: 's'.repeat(43) }) };
    const service = createSessionService({ sessions, rotation, tokens: tokens(now) });
    const result = await service.renew('r'.repeat(43));
    expect(result.ok).toBe(true);
    expect(result.user.rol).toBe('administrador');

    const denied = createSessionService({
      sessions: fakeSessions({ findActiveSession: jest.fn().mockResolvedValue(null) }),
      rotation,
      tokens: tokens(now)
    });
    expect((await denied.renew('r'.repeat(43))).ok).toBe(false);
  });

  it('logout revoca y es idempotente ante token inválido', async () => {
    const now = Date.now();
    const sessions = fakeSessions();
    const service = createSessionService({ sessions, tokens: tokens(now) });
    const issued = await service.issue({ id: '7', rol: 'administrador', habilitado: true, verificado: true });
    expect((await service.revoke(issued.token)).ok).toBe(true);
    expect(sessions.revokeSession).toHaveBeenCalledWith(SID);
    expect((await service.revoke('no-es-un-jwt')).ok).toBe(false);
  });

  it('no revoca una sesión mediante un JWT manipulado', async () => {
    const sessions = fakeSessions();
    const service = createSessionService({ sessions, tokens: tokens(Date.now()) });
    const issued = await service.issue({ id: '7', rol: 'administrador', habilitado: true, verificado: true });
    expect(await service.revoke(`${issued.token}x`)).toEqual({ ok: false });
    expect(sessions.revokeSession).not.toHaveBeenCalled();
  });

  it('no consume renovaciones si no hay rotación atómica', async () => {
    const sessions = fakeSessions();
    const service = createSessionService({ sessions, tokens: tokens(Date.now()) });
    expect(await service.renew('r'.repeat(43))).toEqual({ ok: false });
    expect(sessions.consumeRenewal).not.toHaveBeenCalled();
    expect(sessions.issueRenewal).not.toHaveBeenCalled();
  });
});
