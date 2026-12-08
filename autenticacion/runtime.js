'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');

const { createPoolFromEnv } = require('./repositories/pool');
const { createSessionsRepository } = require('./repositories/sessions');
const { createAuditRepository } = require('./repositories/audit');
const { createRegistrationRepository, DuplicateEmailError } = require('./repositories/registration');
const { createRegistrationLimit } = require('./repositories/registration-limit');
const { createVerificationRepository } = require('./repositories/verification');
const { createRecoveryRepository } = require('./repositories/recovery');
const { validate: validateLogin } = require('./services/login');
const { createTransactionalRuntime } = require('./services/transactional-runtime');
const { createPasswordVerifier } = require('./services/password-verifier');
const { passwordPolicy } = require('./services/password-policy');
const { createSessionService } = require('./services/session-service');
const { createSessionAccessToken } = require('./services/access-token');
const { createCodeTokens } = require('./services/code-tokens');
const { createDevMailer } = require('./services/dev-mailer');
const { createCorreoInterno } = require('./services/correo-interno');
const { readPort } = require('../config/port');
const { createCookies } = require('./http/cookies');
const { createCsrf } = require('./http/csrf');
const { BCRYPT_COST, SESSION_MAX_MS } = require('./config/security');
const { createUsuariosAdmin } = require('./usuarios-admin');
const { createUsuariosEscritura } = require('./usuarios-escritura');
const { createRepartidoresInterno } = require('./repartidores-interno');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_KEYS = 'correo';
const RECOVERY_KEYS = 'codigo,contrasena,correo';
const REGISTER_KEYS = 'apellido,contrasena,correo,nombre,telefono';
const CODE = /^[0-9]{6}$/;
const UNAVAILABLE = { error: 'Servicio no disponible' };
const INVALID = { error: 'Datos inválidos' };

function key(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43,}$/.test(value)) throw new Error('Configuración no disponible');
  const buffer = Buffer.from(value, 'base64url');
  if (buffer.length < 32) throw new Error('Configuración no disponible');
  return buffer;
}

function exact(body, keys) {
  return body && typeof body === 'object' && !Array.isArray(body) &&
    Object.keys(body).sort().join(',') === keys;
}

function email(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length <= 254 && EMAIL.test(normalized) ? normalized : null;
}

function password(value) {
  return passwordPolicy(value);
}

function name(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;
}

function phone(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length >= 6 && trimmed.length <= 32 && /^[0-9+() -]+$/.test(trimmed) ? trimmed : null;
}

function parseCookies(header) {
  const result = Object.create(null);
  if (typeof header !== 'string' || !header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (/^bm_[a-z]+$/.test(name) && value) result[name] = value;
  }
  return result;
}

function iso(value) {
  return value instanceof Date ? value.toISOString() : null;
}

function secondsUntil(value, now) {
  if (!(value instanceof Date)) return 1;
  return Math.max(1, Math.ceil((value.getTime() - now().getTime()) / 1000));
}

// Compone el módulo RF-01 del MVP. Devuelve `null` si la habilitación explícita
// o la configuración no están completas: el endpoint sigue respondiendo 503.
function createAuthRuntime(env = process.env, dependencies = {}) {
  if (!env || env.AUTH_RF01_ENABLED !== 'true') return null;
  let appPool;
  let registrationPool;
  try {
    const jwtKey = key(env.AUTH_JWT_KEY);
    // Recuperación/verificación son independientes del login interno.
    let codeKey = null;
    try { codeKey = key(env.AUTH_CODE_KEY); } catch (_) { /* rutas de códigos cerradas */ }
    if (typeof env.AUTH_JWT_ISSUER !== 'string' || !env.AUTH_JWT_ISSUER.trim() ||
        typeof env.AUTH_JWT_AUDIENCE !== 'string' || !env.AUTH_JWT_AUDIENCE.trim()) return null;

    const now = dependencies.now || (() => new Date());
    appPool = (dependencies.createPool || createPoolFromEnv)(env);
    const getConnection = () => appPool.getConnection();

    const sessionsRepository = createSessionsRepository({ getConnection, now });
    const audit = createAuditRepository({ getConnection, now });
    const tokens = createSessionAccessToken({
      key: jwtKey, issuer: env.AUTH_JWT_ISSUER, audience: env.AUTH_JWT_AUDIENCE, now: () => now().getTime()
    });
    const passwordVerifier = dependencies.passwordVerifier ||
      createPasswordVerifier({ dummyHash: bcrypt.hashSync(crypto.randomBytes(32).toString('base64url'), BCRYPT_COST) });
    // Solo una composición transaccional explícita permite procesar login o
    // renovar. El servidor no inyecta manager hasta validar MySQL y la IP.
    const registrationEnabled = env.AUTH_REGISTRO_CLIENTE_CANDIDATO === 'true' &&
      env.NODE_ENV === 'development' && env.AUTH_LOCAL_LOOPBACK_ONLY === 'true';
    const transactional = dependencies.transactionManager ? createTransactionalRuntime({
      manager: dependencies.transactionManager, attemptsKey: key(env.AUTH_ATTEMPTS_KEY),
      passwordVerifier, tokens, sessions: sessionsRepository,
      canonicalizeIp: dependencies.canonicalizeIp, now: () => now().getTime(),
      permitirClienteNoVerificado: registrationEnabled
    }) : null;
    const sessions = createSessionService({ sessions: sessionsRepository, tokens,
      rotation: transactional && transactional.rotation, now, permitirClienteNoVerificado: registrationEnabled });

    const cookies = createCookies({ env });
    const csrf = createCsrf();
    const codes = codeKey ? createCodeTokens({ key: codeKey, version: Number(env.AUTH_CODE_KEY_VERSION) || 1 }) : null;
    // Las rutas de correo quedan cerradas por defecto: solo se abren con su flag.
    const recuperacionEnabled = env.AUTH_RECUPERACION_CANDIDATA === 'true';
    const verificacionEnabled = env.AUTH_VERIFICACION_EMAIL_CANDIDATA === 'true';
    const mailer = dependencies.mailer || (() => {
      if (env.AUTH_CORREO_INTERNO === 'true') {
        try {
          return createCorreoInterno({
            gatewayPort: readPort(env, 'GATEWAY_PORT', 4000), key: env.INTERNAL_SERVICE_KEY
          });
        } catch (_) {
  return null;
}
      }
      return createDevMailer({ env });
    })();

    let registration = null;
    let registrationLimit = null;
    if (registrationEnabled && transactional && typeof env.DB_REGISTRATION_USER === 'string' &&
        env.DB_REGISTRATION_USER === 'bm_auth_registro' && typeof env.DB_REGISTRATION_PASSWORD === 'string' && env.DB_REGISTRATION_PASSWORD.length > 0) {
      registrationPool = (dependencies.createRegistrationPool || createPoolFromEnv)(env, {
        DB_USER: env.DB_REGISTRATION_USER, DB_PASSWORD: env.DB_REGISTRATION_PASSWORD
      });
      registration = createRegistrationRepository({ getConnection: () => registrationPool.getConnection(), now });
      registrationLimit = createRegistrationLimit({ manager: dependencies.transactionManager, key: key(env.AUTH_ATTEMPTS_KEY) });
    }
    const verification = createVerificationRepository({ getConnection, now });
    const recovery = createRecoveryRepository({ getConnection, now });

    function sessionCookies(result) {
      return [
        cookies.access(result.token),
        cookies.refresh(result.refreshToken, secondsUntil(result.expiresAt, now)),
        cookies.csrf(csrf.generate())
      ];
    }

    function auditFailure(action, reason) {
      audit.record({ action, result: 'fallido', reason }).catch(() => { /* no altera la denegación */ });
    }

    return {
      enabled: true,
      usuariosAdmin: createUsuariosAdmin(appPool),
      usuariosEscritura: dependencies.transactionManager ? createUsuariosEscritura({ manager: dependencies.transactionManager }) : null,
      repartidoresInterno: appPool && typeof appPool.execute === 'function' ? createRepartidoresInterno(appPool) : null,
      registrationEnabled,

      async login({ body, ip } = {}) {
        const input = validateLogin(body);
        if (!input) return { status: 400, body: INVALID };
        if (!transactional) return { status: 503, body: UNAVAILABLE };
        const result = await transactional.login(input, { ip });
        if (result.status !== 200) {
          auditFailure('login', 'credenciales');
          return result;
        }
        const session = result.body;
        // La auditoría esencial ya se confirma junto con sesión y renovación.
        return {
          status: 200,
          body: { usuario: session.user, expiresAt: iso(session.expiresAt) },
          cookies: sessionCookies(session)
        };
      },

      async refresh({ cookieHeader, csrfHeader } = {}) {
        const jar = parseCookies(cookieHeader);
        if (!csrf.verify(csrfHeader, jar.bm_csrf)) return { status: 403, body: { error: 'Solicitud inválida' } };
        const result = await sessions.renew(jar.bm_refresh);
        if (!result.ok) return { status: 401, body: { error: 'Sesión inválida' } };
        return {
          status: 200,
          body: { usuario: result.user, expiresAt: iso(result.expiresAt) },
          cookies: sessionCookies(result)
        };
      },

      async logout({ cookieHeader, csrfHeader } = {}) {
        const jar = parseCookies(cookieHeader);
        if (!csrf.verify(csrfHeader, jar.bm_csrf)) return { status: 403, body: { error: 'Solicitud inválida' } };
        const result = await sessions.revoke(jar.bm_access);
        if (!result.ok) return { status: 503, body: UNAVAILABLE };
        if (result.ok) {
          await audit.record({ action: 'logout', result: 'exito' }).catch(() => { /* sesión ya revocada */ });
        }
        return {
          status: 204,
          body: null,
          cookies: [cookies.clearAccess(), cookies.clearRefresh(), cookies.clearCsrf()]
        };
      },

      async session({ cookieHeader } = {}) {
        const jar = parseCookies(cookieHeader);
        const active = await sessions.check(jar.bm_access);
        if (!active) return { status: 401, body: { error: 'Sesión inválida' } };
        return {
          status: 200,
          body: { usuario: active.user, expiresAt: iso(active.expiresAt) }
        };
      },

      async register({ body } = {}) {
        if (!registration || !registrationLimit) return { status: 503, body: UNAVAILABLE };
        try {
          if (!await registrationLimit.reserve()) return { status: 429, body: { error: 'Demasiadas solicitudes' } };
        } catch (_) { return { status: 503, body: UNAVAILABLE }; }
        if (!exact(body, REGISTER_KEYS)) return { status: 400, body: INVALID };
        const correo = email(body.correo);
        const nombre = name(body.nombre, 100);
        const apellido = name(body.apellido, 100);
        const telefono = phone(body.telefono);
        if (!correo || !nombre || !apellido || !telefono || !password(body.contrasena)) {
          return { status: 400, body: INVALID };
        }
        try {
          const hash = await bcrypt.hash(body.contrasena, BCRYPT_COST);
          await registration.createUnverifiedClient({
            nombre, apellido, correo, telefono, hash, correlationId: audit.newCorrelationId()
          });
        } catch (error) {
          // No revelar si el correo ya estaba registrado.
          if (error instanceof DuplicateEmailError) {
            return { status: 201, body: { mensaje: 'Registro recibido. Puedes intentar iniciar sesión.' } };
          }
          return { status: 503, body: UNAVAILABLE };
        }
        return { status: 201, body: { mensaje: 'Registro recibido. Puedes intentar iniciar sesión.' } };
      },

      async confirmEmail({ cookieHeader, csrfHeader, body } = {}) {
        if (!verificacionEnabled || !codes) return { status: 503, body: UNAVAILABLE };
        if (!exact(body, 'codigo') || typeof body.codigo !== 'string' || !CODE.test(body.codigo)) {
          return { status: 400, body: INVALID };
        }
        const jar = parseCookies(cookieHeader);
        if (!csrf.verify(csrfHeader, jar.bm_csrf)) return { status: 403, body: { error: 'Solicitud inválida' } };
        const active = await sessions.check(jar.bm_access);
        if (!active || !active.user || active.user.rol !== 'cliente') return { status: 401, body: { error: 'Sesión inválida' } };
        const usuarioId = String(active.user.id);
        const cuenta = await verification.cuenta({ usuarioId });
        if (!cuenta.ok || !cuenta.habilitado) return { status: 400, body: { error: 'Código inválido o vencido.' } };
        const result = await verification.consume({
          usuarioId, correo: cuenta.correo, codigoHmac: codes.emailHash(cuenta.correo, body.codigo),
          correlationId: audit.newCorrelationId()
        });
        return result.ok
          ? { status: 200, body: { mensaje: 'Correo verificado.' } }
          : { status: 400, body: { error: 'Código inválido o vencido.' } };
      },

      async estadoVerificacion({ cookieHeader } = {}) {
        if (!verificacionEnabled) return { status: 503, body: UNAVAILABLE };
        const active = await sessions.check(parseCookies(cookieHeader).bm_access);
        if (!active) return { status: 401, body: { error: 'Sesión inválida' } };
        const cuenta = await verification.cuenta({ usuarioId: String(active.user.id) });
        if (!cuenta.ok) return { status: 503, body: UNAVAILABLE };
        return { status: 200, body: { verificado: cuenta.verificado } };
      },

      async resendEmail({ cookieHeader, csrfHeader } = {}) {
        if (!verificacionEnabled || !codes) return { status: 503, body: UNAVAILABLE };
        const jar = parseCookies(cookieHeader);
        if (!csrf.verify(csrfHeader, jar.bm_csrf)) return { status: 403, body: { error: 'Solicitud inválida' } };
        const active = await sessions.check(jar.bm_access);
        if (!active || !active.user || active.user.rol !== 'cliente') return { status: 401, body: { error: 'Sesión inválida' } };
        if (!mailer || !mailer.available) return { status: 503, body: UNAVAILABLE };
        const usuarioId = String(active.user.id);
        const cuenta = await verification.cuenta({ usuarioId });
        const generico = { status: 202, body: { mensaje: 'Si tu correo requiere verificación, recibirás un mensaje.' } };
        if (!cuenta.ok || !cuenta.habilitado || cuenta.verificado) return generico;
        const code = codes.emailCode();
        const result = await verification.request({
          usuarioId, correo: cuenta.correo, codigoHmac: codes.emailHash(cuenta.correo, code),
          claveVersion: codes.version, expiraEn: new Date(now().getTime() + 15 * 60 * 1000),
          correlationId: audit.newCorrelationId()
        });
        if (result.sent) {
          try {
            await mailer.send({ to: cuenta.correo, subject: 'Verifica tu cuenta BasicMarket', code, kind: 'verificacion' });
          } catch (error) {
            // Solo un rechazo definitivo invalida el código; un timeout es
            // ambiguo y se resuelve con la expiración de 15 minutos.
            if (error && error.definitivo === true) {
              await verification.invalidar({ usuarioId, verificacionId: result.verificacionId }).catch(() => {});
            }
          }
        }
        return generico;
      },

      async requestRecovery({ body } = {}) {
        if (!recuperacionEnabled || !codes) return { status: 503, body: UNAVAILABLE };
        if (!mailer || !mailer.available) return { status: 503, body: UNAVAILABLE };
        if (!exact(body, EMAIL_KEYS)) return { status: 400, body: INVALID };
        const correo = email(body.correo);
        if (!correo) return { status: 400, body: INVALID };
        const id = crypto.randomBytes(16).toString('hex');
        const code = codes.recoveryCode();
        const result = await recovery.request({
          correo, id, secretoHmac: codes.recoveryHash(correo, code), claveVersion: codes.version,
          expiraEn: new Date(now().getTime() + 15 * 60 * 1000), correlationId: audit.newCorrelationId()
        });
        if (result.sent) {
          try {
            await mailer.send({ to: correo, subject: 'Recupera tu contraseña BasicMarket', code, kind: 'recuperacion' });
          } catch (error) {
            // Solo un rechazo definitivo invalida el código; un timeout es
            // ambiguo y se resuelve con la expiración de 15 minutos.
            if (error && error.definitivo === true) {
              await recovery.invalidar({ id }).catch(() => {});
            }
          }
        }
        return { status: 202, body: { mensaje: 'Si la cuenta existe, recibirás un mensaje de recuperación.' } };
      },

      async confirmRecovery({ body } = {}) {
        if (!recuperacionEnabled || !codes) return { status: 503, body: UNAVAILABLE };
        if (!exact(body, RECOVERY_KEYS)) return { status: 400, body: INVALID };
        const correo = email(body.correo);
        if (!correo || typeof body.codigo !== 'string' || !CODE.test(body.codigo) || !password(body.contrasena)) {
          return { status: 400, body: INVALID };
        }
        const hash = await bcrypt.hash(body.contrasena, BCRYPT_COST);
        const result = await recovery.confirm({
          correo, secretoHmac: codes.recoveryHash(correo, body.codigo), hashNuevo: hash,
          correlationId: audit.newCorrelationId()
        });
        return result.ok
          ? { status: 200, body: { mensaje: 'Contraseña actualizada. Vuelve a iniciar sesión.' } }
          : { status: 400, body: { error: 'Código inválido o vencido.' } };
      },

      async close() {
        const pools = [appPool, registrationPool].filter(Boolean);
        await Promise.all(pools.map((pool) => pool.end().catch(() => {})));
      }
    };
  } catch (_) {
    if (appPool) appPool.end().catch(() => {});
    if (registrationPool) registrationPool.end().catch(() => {});
    return null;
  }
}

module.exports = { createAuthRuntime, parseCookies, SESSION_MAX_MS };
