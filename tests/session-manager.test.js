'use strict';

const { createSessionManager } = require('../autenticacion/services/session-manager');

const HOUR = 60 * 60 * 1000;

function createWorld() {
  const world = {
    sessions: new Map(),
    renewals: new Map(),
    user: { id: '7', habilitado: true, verificado: true, rol: 'administrador' },
    now: new Date('2026-01-01T00:00:00.000Z'),
    fail: null,
    seq: 0,
    advance(ms) { world.now = new Date(world.now.getTime() + ms); }
  };
  const repo = {
    async createSession({ usuarioId }) {
      if (world.fail === 'createSession') throw new Error('db privada');
      const sessionId = (++world.seq).toString(16).padStart(32, '0');
      const expiraEn = new Date(world.now.getTime() + 8 * HOUR);
      world.sessions.set(sessionId, { usuarioId, revocada: false, expiraEn });
      return { sessionId, creadaEn: world.now, expiraEn };
    },
    async issueRenewal({ sessionId }) {
      if (world.fail === 'issueRenewal') throw new Error('db privada');
      const session = world.sessions.get(sessionId);
      if (!session || session.revocada || session.expiraEn.getTime() <= world.now.getTime()) return null;
      const secret = String(++world.seq).padStart(43, '0');
      world.renewals.set(secret, { sessionId, used: false });
      return { id: secret, secret, expiraEn: session.expiraEn };
    },
    async findActiveSession(sessionId) {
      if (world.fail === 'findActiveSession') throw new Error('db privada');
      const session = world.sessions.get(sessionId);
      if (!session || session.revocada || session.expiraEn.getTime() <= world.now.getTime()) return null;
      return { sessionId, usuarioId: session.usuarioId, expiraEn: session.expiraEn, user: { ...world.user } };
    },
    async consumeRenewal({ token }) {
      if (world.fail === 'consumeRenewal') throw new Error('db privada');
      const renewal = world.renewals.get(token);
      if (!renewal) return { ok: false, reason: 'invalid' };
      if (renewal.used) {
        const session = world.sessions.get(renewal.sessionId);
        if (session) session.revocada = true;
        for (const other of world.renewals.values()) {
          if (other.sessionId === renewal.sessionId) other.used = true;
        }
        return { ok: false, reason: 'reuse' };
      }
      renewal.used = true;
      return { ok: true, sessionId: renewal.sessionId };
    },
    async revokeSession(sessionId) {
      if (world.fail === 'revokeSession') throw new Error('db privada');
      const session = world.sessions.get(sessionId);
      if (session) session.revocada = true;
      return { revoked: Boolean(session) };
    }
  };
  const tokens = {
    sign: jest.fn((sub, sid) => `jwt.${sub}.${sid}`),
    verify: jest.fn((token) => {
      const parts = typeof token === 'string' ? token.split('.') : [];
      if (parts.length !== 3 || parts[0] !== 'jwt' || !parts[1] || !parts[2]) throw new Error('Token inválido');
      return { sub: parts[1], sid: parts[2] };
    })
  };
  return { world, repo, tokens, manager: createSessionManager({ sessions: repo, tokens, now: () => world.now }) };
}

describe('gestor de sesiones', () => {
  test.each([null, undefined, 0, '2026-01-01T08:00:00.000Z', new Date(NaN)])(
    'rechaza expiración de sesión no válida sin convertirla: %s', async (expiry) => {
      const { manager, repo } = createWorld();
      const original = repo.createSession;
      repo.createSession = async (input) => ({ ...await original(input), expiraEn: expiry });
      await expect(manager.issue({ id: '7', rol: 'administrador' })).rejects.toThrow('Sesión no disponible');
    }
  );

  test.each([null, undefined, 0, '2026-01-01T08:00:00.000Z', new Date(NaN)])(
    'check rechaza expiración no válida sin convertirla: %s', async (expiry) => {
      const { manager, repo } = createWorld();
      const session = await manager.issue({ id: '7', rol: 'administrador' });
      const original = repo.findActiveSession;
      repo.findActiveSession = async (id) => ({ ...await original(id), expiraEn: expiry });
      expect(await manager.check(session.token)).toEqual({ ok: false });
    }
  );
  test('issue crea sesión, renovación y token de acceso', async () => {
    const { manager, world, tokens } = createWorld();
    const session = await manager.issue({ id: '7', rol: 'administrador' });
    expect(session.sessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(session.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(session.token).toBe(`jwt.7.${session.sessionId}`);
    expect(session.expiresAt).toBe('2026-01-01T08:00:00.000Z');
    expect(tokens.sign).toHaveBeenCalledWith('7', session.sessionId);
    expect(world.sessions.size).toBe(1);
  });

  test('issue rechaza roles no autorizados y configuración incompleta', async () => {
    const { manager } = createWorld();
    await expect(manager.issue({ id: '7', rol: 'cliente' })).rejects.toThrow('Sesión no disponible');
    await expect(manager.issue({ id: '7', rol: 'repartidor' })).rejects.toThrow('Sesión no disponible');
    await expect(manager.issue({ id: '0', rol: 'cajero' })).rejects.toThrow('Sesión no disponible');
    expect(() => createSessionManager({ sessions: {}, tokens: {} })).toThrow('Sesión no disponible');
  });

  test('rotación: token viejo inválido y token nuevo válido', async () => {
    const { manager } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'cajero' });
    const rotated = await manager.renew(first.refreshToken);
    expect(rotated.ok).toBe(true);
    expect(rotated.refreshToken).not.toBe(first.refreshToken);
    expect(await manager.check(rotated.token)).toMatchObject({ ok: true });
    const second = await manager.renew(rotated.refreshToken);
    expect(second.ok).toBe(true);
    expect(second.refreshToken).not.toBe(rotated.refreshToken);
    expect(await manager.check(second.token)).toMatchObject({ ok: true });
    const replay = await manager.renew(first.refreshToken);
    expect(replay).toEqual({ ok: false });
    // Reutilización estricta: la sesión queda revocada y el token rotado deja de servir.
    expect(await manager.check(second.token)).toEqual({ ok: false });
  });

  test('reutilización revoca la sesión de forma inmediata', async () => {
    const { manager, world } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    expect(await manager.renew(first.refreshToken)).toMatchObject({ ok: true });
    expect(await manager.renew(first.refreshToken)).toEqual({ ok: false });
    expect([...world.sessions.values()][0].revocada).toBe(true);
  });

  test('renovación expira con la sesión y rechaza tras 8 h', async () => {
    const { manager, world } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    world.advance(8 * HOUR + 1);
    expect(await manager.renew(first.refreshToken)).toEqual({ ok: false });
    expect(await manager.check(first.token)).toEqual({ ok: false });
  });

  test('renovación falla si el usuario se deshabilita o cambia de rol', async () => {
    for (const change of [{ habilitado: false }, { verificado: false }, { rol: 'cliente' }]) {
      const { manager, world } = createWorld();
      const first = await manager.issue({ id: '7', rol: 'administrador' });
      world.user = { ...world.user, ...change };
      expect(await manager.renew(first.refreshToken)).toEqual({ ok: false });
      expect([...world.sessions.values()][0].revocada).toBe(true);
    }
  });

  test('renovación falla cerrado si no puede emitir el siguiente token', async () => {
    const { manager, world } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    world.fail = 'issueRenewal';
    expect(await manager.renew(first.refreshToken)).toEqual({ ok: false });
    expect([...world.sessions.values()][0].revocada).toBe(true);
    world.fail = 'consumeRenewal';
    expect(await manager.renew(first.refreshToken)).toEqual({ ok: false });
  });

  test('check valida estado de sesión, usuario y rol en cada petición', async () => {
    const { manager, world } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    expect(await manager.check(first.token, { roles: ['administrador'] })).toMatchObject({ ok: true });
    expect(await manager.check(first.token, { roles: ['cajero'] })).toEqual({ ok: false });
    world.user = { ...world.user, rol: 'cajero' };
    expect(await manager.check(first.token, { roles: ['administrador'] })).toEqual({ ok: false });
    expect(await manager.check(first.token, { roles: ['cajero'] })).toMatchObject({ ok: true });
    world.user = { ...world.user, habilitado: false };
    expect(await manager.check(first.token)).toEqual({ ok: false });
    world.user = { ...world.user, habilitado: true, verificado: false };
    expect(await manager.check(first.token)).toEqual({ ok: false });
  });

  test('check sin lista explícita solo admite administrador o cajero', async () => {
    const { manager, world } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    world.user = { ...world.user, rol: 'cliente' };
    expect(await manager.check(first.token)).toEqual({ ok: false });
    world.user = { ...world.user, rol: 'repartidor' };
    expect(await manager.check(first.token)).toEqual({ ok: false });
    world.user = { ...world.user, rol: 'cajero' };
    expect(await manager.check(first.token)).toMatchObject({ ok: true });
  });

  test('check rechaza token inválido, sid ajeno y fallo de persistencia', async () => {
    const { manager, world, tokens } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    expect(await manager.check(undefined)).toEqual({ ok: false });
    expect(await manager.check('no-es-jwt')).toEqual({ ok: false });
    expect(await manager.check(`jwt.8.${first.sessionId}`)).toEqual({ ok: false });
    expect(await manager.check(`jwt.7.${'0'.repeat(32)}`)).toEqual({ ok: false });
    tokens.verify.mockImplementationOnce(() => { throw new Error('firma inválida'); });
    expect(await manager.check(first.token)).toEqual({ ok: false });
    world.fail = 'findActiveSession';
    expect(await manager.check(first.token)).toEqual({ ok: false });
  });

  test('revocación inmediata hace fallar la comprobación posterior', async () => {
    const { manager } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    expect(await manager.revoke(first.sessionId)).toEqual({ ok: true });
    expect(await manager.check(first.token)).toEqual({ ok: false });
    expect(await manager.revoke(first.sessionId)).toEqual({ ok: true });
    expect(await manager.logout(first.sessionId)).toEqual({ ok: true });
  });

  test('revocación devuelve fallo cerrado si la persistencia falla', async () => {
    const { manager, world } = createWorld();
    const first = await manager.issue({ id: '7', rol: 'administrador' });
    world.fail = 'revokeSession';
    expect(await manager.revoke(first.sessionId)).toEqual({ ok: false });
  });

  test('revalida la expiración absoluta aunque el repositorio devuelva la sesión', async () => {
    const sessionId = 'ab'.repeat(16);
    let now = new Date('2026-01-01T06:59:59.000Z');
    const sessions = {
      createSession: jest.fn(),
      issueRenewal: jest.fn(),
      consumeRenewal: jest.fn().mockResolvedValue({ ok: true, sessionId }),
      revokeSession: jest.fn().mockResolvedValue({ revoked: true }),
      findActiveSession: jest.fn().mockResolvedValue({
        sessionId,
        usuarioId: '7',
        expiraEn: new Date('2026-01-01T07:00:00.000Z'),
        user: { id: '7', habilitado: true, verificado: true, rol: 'administrador' }
      })
    };
    const tokens = { sign: () => 'jwt', verify: () => ({ sub: '7', sid: sessionId }) };
    const manager = createSessionManager({ sessions, tokens, now: () => now });
    expect(await manager.check('jwt')).toMatchObject({ ok: true });
    now = new Date('2026-01-01T07:00:01.000Z');
    expect(await manager.check('jwt')).toEqual({ ok: false });
    expect(await manager.renew('r'.repeat(43))).toEqual({ ok: false });
    expect(sessions.revokeSession).toHaveBeenCalled();
  });
});
