'use strict';

const bcrypt = require('bcrypt');
const { createTransactionalLogin, FIND } = require('../autenticacion/services/transactional-login');
const { createPasswordVerifier } = require('../autenticacion/services/password-verifier');
const { createTransactionalAttempts, SQL: A } = require('../autenticacion/repositories/attempts-transactional');
const { createVerifiedSessionTransaction, SQL: S } = require('../autenticacion/repositories/verified-session-transactional');
const { createTransactionManager } = require('../autenticacion/repositories/transaction-manager');
const { SQL: R } = require('../autenticacion/repositories/commit-reconciliation');
const { SQL: P } = require('../autenticacion/repositories/postcommit-validity');

const base = Date.parse('2026-01-01T00:00:00Z');
let hash;
beforeAll(async () => { hash = await bcrypt.hash('clave sintética', 4); });

function setup(permitirClienteNoVerificado = false) {
  let millis = base;
  let sequence = 0;
  const now = jest.fn(() => new Date(base + 365 * 24 * 60 * 60 * 1000));
  const user = { id: '12', correo_normalizado: 'persona@example.test', habilitado: 1,
    correo_verificado_en: new Date(base - 1000), rol: 'administrador', hash_bcrypt: hash,
    cambiado_en: new Date(base - 1000) };
  const state = { missing: false, mutate: false, mutateHash: false, failInsert: false, commitNumber: 0, unknown: 0, expireCommit: 0, commits: 0, rollbacks: 0, session: null, renewal: null, postMissing: false, badPostClock: false, badLookupClock: false };
  const calls = [];
  const attempts = createTransactionalAttempts({ versions: [{ version: 1, key: Buffer.alloc(32, 7) }],
    requiredVersions: [1], writeVersion: 1, now, canonicalizeIp: (ip) => ip });
  const verifiedSession = createVerifiedSessionTransaction({ attempts, now, permitirClienteNoVerificado });
  const execute = jest.fn(async (sql, args) => {
    calls.push(sql);
    if (sql === A.utcNow || sql === S.utcNow) return [[{ ahora_utc: (state.badPostClock && state.commitNumber >= 3) || (state.badLookupClock && state.commitNumber === 1) ? null : new Date(millis) }]];
    if (sql === A.lock) return [[{ ambito: args[0] }]];
    if (sql === A.relevant) return [[]];
    if (sql === A.lockAttempt) return [[{ reservada_en: new Date(base), vence_en: new Date(base + 30000) }]];
    if (sql === FIND) return [state.missing ? [] : [{ ...user }]];
    if (sql === S.lockUser) return [[{ ...user, rol: state.mutate ? 'cajero' : user.rol }]];
    if (sql === S.lockCredential) return [[{ hash_bcrypt: state.mutateHash ? '$2b$04$' + 'a'.repeat(53) : user.hash_bcrypt, cambiado_en: user.cambiado_en }]];
    if (sql === S.insertRenewal && state.failInsert) return [{ affectedRows: 0 }];
    if (sql === S.insertSession) state.session = args;
    if (sql === S.insertRenewal) state.renewal = args;
    if (sql === P.rows) {
      if (state.postMissing || !state.session || !state.renewal) return [[]];
      const s = state.session, r = state.renewal;
      return [[{ sesion_id: s[0], usuario_id: s[1], creada_en: s[2], sesion_expira: s[3], sesion_revocada: null,
        renovacion_id: r[0], renovacion_sesion: r[1], secreto_hash: r[2], emitida_en: r[3], renovacion_expira: r[4], utilizada_en: null, renovacion_revocada: null }]];
    }
    if (sql === P.validity) return [[{ sesion_vigente: 1, renovacion_vigente: 1 }]];
    return [{ affectedRows: 1 }];
  });
  const leases = [];
  const provider = { acquire: async () => {
    const connection = { execute, beginTransaction: jest.fn(), rollback: jest.fn(async () => { state.rollbacks++; }),
      commit: jest.fn(async () => {
        state.commitNumber++;
        if (state.commitNumber === state.unknown) throw new Error('privado');
        state.commits++;
        if (state.commitNumber === state.expireCommit) millis = base + 30000;
      }) };
    const lease = { cleanExclusiveUtc: true, connection, release: jest.fn(), destroy: jest.fn() };
    leases.push(lease); return lease;
  } };
  const manager = createTransactionManager({ provider, timeoutMs: 1000 });
  const passwordVerifier = createPasswordVerifier({ dummyHash: hash });
  const verify = jest.spyOn(passwordVerifier, 'verify');
  const login = createTransactionalLogin({ manager, attempts, verifiedSession, passwordVerifier, now, permitirClienteNoVerificado,
    randomBytes: (n) => Buffer.alloc(n, ++sequence) });
  return { login, state, user, calls, leases, verify, execute, now };
}
const body = { correo: 'persona@example.test', contrasena: 'clave sintética' };
const context = { ip: '192.0.2.1' };

test.each(['administrador', 'cajero', 'cliente', 'repartidor'])('login transaccional admite rol verificado %s', async (role) => {
  const f = setup(); f.user.rol = role;
  const result = await f.login(body, context);
  expect(result.status).toBe(200);
  expect(result.body.role).toBe(role);
});

test('cliente sin correo verificado no obtiene sesión', async () => {
  const f = setup(); f.user.rol = 'cliente'; f.user.correo_verificado_en = null;
  expect((await f.login(body, context)).status).toBe(401);
  expect(f.calls).not.toContain(S.insertSession);
});

test('con candidato activo solo el cliente no verificado inicia sesión', async () => {
  const f = setup(true); f.user.rol = 'cliente'; f.user.correo_verificado_en = null;
  expect((await f.login(body, context)).status).toBe(200);
  const staff = setup(true); staff.user.rol = 'cajero'; staff.user.correo_verificado_en = null;
  expect((await staff.login(body, context)).status).toBe(401);
});

test('bcrypt real: reserva, revalida y confirma sesión y renovación en la misma transacción', async () => {
  const f = setup();
  const result = await f.login(body, context);
  expect(result.status).toBe(200);
  expect(f.verify).toHaveBeenCalledWith(body.contrasena, hash);
  expect(f.calls.indexOf(A.insert)).toBeLessThan(f.calls.indexOf(FIND));
  expect(f.calls.indexOf(A.finish)).toBeLessThan(f.calls.indexOf(S.lockUser));
  expect(f.calls).toEqual(expect.arrayContaining([S.lockCredential, S.insertSession, S.insertRenewal, S.audit]));
  expect(f.state.commits).toBe(4);
  expect(f.leases[3].connection).not.toBe(f.leases[2].connection);
  expect(f.now).not.toHaveBeenCalled();
});

test.each(['incorrecta', 'ausente', 'inhabilitado'])('rechaza y confirma intento fallido: %s', async (kind) => {
  const f = setup();
  if (kind === 'ausente') f.state.missing = true;
  if (kind === 'inhabilitado') f.user.habilitado = 0;
  const result = await f.login(kind === 'incorrecta' ? { ...body, contrasena: 'distinta' } : body, context);
  expect(result).toEqual({ status: 401, body: { error: 'Credenciales inválidas' } });
  expect(f.verify).toHaveBeenCalledTimes(1);
  expect(f.calls).toContain(A.finish);
  expect(f.calls).not.toContain(S.insertSession);
});

test('cambio de rol tras snapshot revierte confirmación y no emite', async () => {
  const f = setup(); f.state.mutate = true;
  expect((await f.login(body, context)).status).toBe(503);
  expect(f.state.rollbacks).toBe(1);
  expect(f.calls).not.toContain(S.insertSession);
});

test('cambio de hash después de bcrypt impide emitir y revierte', async () => {
  const f = setup(); f.state.mutateHash = true;
  expect((await f.login(body, context)).status).toBe(503);
  expect(f.state.rollbacks).toBe(1);
  expect(f.calls).not.toContain(S.insertSession);
});

test('reserva que vence al confirmarse no llega a bcrypt', async () => {
  const f = setup(); f.state.expireCommit = 1;
  expect((await f.login(body, context)).status).toBe(503);
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.state.rollbacks).toBe(0);
});

test('fallo del reloj MySQL en la búsqueda impide bcrypt y emisión', async () => {
  const f = setup(); f.state.badLookupClock = true;
  expect(await f.login(body, context)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  expect(f.verify).not.toHaveBeenCalled();
  expect(f.state.rollbacks).toBe(1);
});

test('fallo de inserción de renovación revierte y oculta error', async () => {
  const f = setup(); f.state.failInsert = true;
  expect(await f.login(body, context)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  expect(f.state.rollbacks).toBe(1);
});

test('commit incierto destruye conexión y no emite', async () => {
  const f = setup(); f.state.unknown = 3;
  expect((await f.login(body, context)).status).toBe(503);
  expect(f.leases[2].destroy).toHaveBeenCalledTimes(1);
  expect(f.leases[2].connection.rollback).not.toHaveBeenCalled();
  expect(f.leases).toHaveLength(4);
  expect(f.leases[3].connection.execute).toHaveBeenCalledWith(R.session, expect.any(Array));
  expect(f.calls.filter((sql) => sql === S.insertSession)).toHaveLength(1);
});

test('login sin respuesta de commit reconcilia IDs originales y nunca entrega secreto', async () => {
  const f = setup(); f.state.unknown = 3;
  const original = f.execute.getMockImplementation();
  let sessionId, renewalId, correlationId;
  f.execute.mockImplementation(async (sql, args) => {
    if (sql === S.insertSession) sessionId = args[0];
    if (sql === S.insertRenewal) renewalId = args[0];
    if (sql === S.audit) correlationId = args[5];
    if (sql === R.session) {
      expect(args[0]).toEqual(sessionId);
      return [[{ id: sessionId, usuario_id: '12', revocada_en: null }]];
    }
    if (sql === R.renewal) {
      expect(args[0]).toEqual(renewalId);
      return [[{ id: renewalId, sesion_id: sessionId }]];
    }
    if (sql === R.audit) {
      expect(args[0]).toEqual(correlationId);
      return [[{ sujeto_usuario_id: '12', accion: 'inicio_sesion', resultado: 'exito' }]];
    }
    if (sql === R.revokeSession || sql === R.revokeFamily) return [{ affectedRows: 1 }];
    return original(sql, args);
  });
  expect(await f.login(body, context)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  expect(f.leases[2].destroy).toHaveBeenCalledTimes(1);
  expect(f.leases[3].connection.execute).toHaveBeenCalledWith(R.revokeSession, [sessionId]);
  expect(f.leases[3].connection.execute).toHaveBeenCalledWith(R.revokeFamily, [sessionId]);
  expect(f.leases[3].connection).not.toBe(f.leases[2].connection);
});

test('vencimiento durante commit confirmado no devuelve renovación ni afirma rollback', async () => {
  const f = setup(); f.state.expireCommit = 3;
  expect((await f.login(body, context)).status).toBe(503);
  expect(f.state.commits).toBe(4);
  expect(f.state.rollbacks).toBe(1); // Falló solo la reconciliación simulada posterior.
});

test.each(['postMissing', 'badPostClock'])('fallo postcommit %s no entrega credenciales', async (field) => {
  const f = setup(); f.state[field] = true;
  expect(await f.login(body, context)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  expect(f.state.commits).toBe(4);
  expect(f.leases[3].connection).not.toBe(f.leases[2].connection);
});

test('commit incierto de comprobación postcommit tampoco entrega credenciales', async () => {
  const f = setup(); f.state.unknown = 4;
  expect(await f.login(body, context)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  expect(f.leases[3].destroy).toHaveBeenCalledTimes(1);
  expect(f.calls.filter((sql) => sql === S.insertSession)).toHaveLength(1);
});

test('entrada inválida e IP ausente fallan sin emitir', async () => {
  const f = setup();
  expect((await f.login({}, context)).status).toBe(400);
  expect((await f.login(body, {})).status).toBe(503);
  expect(f.verify).not.toHaveBeenCalled();
});

// Diagnóstico local: solo etapa y código permitido. La respuesta HTTP sigue siendo genérica.
describe('diagnóstico local de rechazo', () => {
  let restore = null;
  function capture() {
    const nodeEnv = process.env.NODE_ENV;
    const local = process.env.AUTH_LOCAL_LOOPBACK_ONLY;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env.NODE_ENV = 'development';
    process.env.AUTH_LOCAL_LOOPBACK_ONLY = 'true';
    restore = () => {
      process.env.NODE_ENV = nodeEnv;
      if (local === undefined) delete process.env.AUTH_LOCAL_LOOPBACK_ONLY;
      else process.env.AUTH_LOCAL_LOOPBACK_ONLY = local;
      warn.mockRestore();
    };
    return () => warn.mock.calls.map((call) => call[0]);
  }
  afterEach(() => { if (restore) restore(); restore = null; });

  test('bloqueo de intentos no compara contraseña y deja etapa segura', async () => {
    const f = setup();
    const original = f.execute.getMockImplementation();
    f.execute.mockImplementation(async (sql, args) => {
      if (sql === A.relevant && args[0] === 'correo') {
        return [Array.from({ length: 5 }, (_, i) => ({ solicitud_id: Buffer.alloc(16, i + 1) }))];
      }
      return original(sql, args);
    });
    const lines = capture();
    const result = await f.login(body, context);
    expect(result).toEqual({ status: 401, body: { error: 'Credenciales inválidas' } });
    expect(f.verify).not.toHaveBeenCalled();
    expect(lines()).toEqual(['[Auth RF-01] etapa=login_bloqueo_intentos codigo=SIN_CODIGO']);
  });

  test.each([
    ['usuario ausente', 'login_usuario_ausente', (f) => { f.state.missing = true; }, body],
    ['clave distinta', 'login_clave_no_coincide', () => {}, { ...body, contrasena: 'otra clave sintética' }],
    ['cuenta inhabilitada', 'login_cuenta_inhabilitada', (f) => { f.user.habilitado = 0; }, body],
    ['correo sin verificar', 'login_correo_no_verificado', (f) => { f.user.correo_verificado_en = null; }, body],
    ['rol no permitido', 'login_rol_no_permitido', (f) => { f.user.rol = 'desconocido'; }, body]
  ])('%s: rechaza con respuesta genérica y etapa %s', async (_name, stage, prepare, payload) => {
    const f = setup();
    f.user.rol = 'cliente';
    prepare(f);
    const lines = capture();
    const result = await f.login(payload, context);
    expect(result).toEqual({ status: 401, body: { error: 'Credenciales inválidas' } });
    const suffix = stage === 'login_clave_no_coincide'
      ? ` detalle=${Buffer.byteLength(payload.contrasena, 'utf8')}` : '';
    expect(lines()).toEqual([`[Auth RF-01] etapa=${stage} codigo=SIN_CODIGO${suffix}`]);
    const printed = lines().join(' ');
    expect(printed).not.toContain('clave sintética');
    expect(printed).not.toContain('otra clave sintética');
    expect(printed).not.toContain('persona@example.test');
    expect(printed).not.toContain('$2b$');
  });

  test('un rechazo por clave no registra la contraseña ni el hash', async () => {
    const f = setup();
    f.user.rol = 'cliente';
    const lines = capture();
    await f.login({ ...body, contrasena: 'secreto-de-prueba-01' }, context);
    expect(lines()).toEqual([
      `[Auth RF-01] etapa=login_clave_no_coincide codigo=SIN_CODIGO detalle=${Buffer.byteLength('secreto-de-prueba-01', 'utf8')}`
    ]);
    expect(lines().some((line) => line.includes('secreto-de-prueba-01') || line.includes(hash))).toBe(false);
  });

  test('una contraseña con espacio final se distingue por su longitud', async () => {
    const f = setup();
    f.user.rol = 'cliente';
    const lines = capture();
    await f.login({ ...body, contrasena: `${body.contrasena} ` }, context);
    expect(lines()).toEqual([
      `[Auth RF-01] etapa=login_clave_no_coincide codigo=SIN_CODIGO detalle=${Buffer.byteLength(body.contrasena, 'utf8') + 1}`
    ]);
  });
});
