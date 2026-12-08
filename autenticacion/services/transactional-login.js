'use strict';

const crypto = require('crypto');
const { validate } = require('./login');
const { createCommitReconciliation } = require('../repositories/commit-reconciliation');
const { confirmPostcommit, SQL: POST } = require('../repositories/postcommit-validity');
const { diagnostic } = require('../diagnostic');
const { correoAdmisible } = require('./verification-policy');

// Preparación aislada; no conectar a HTTP ni a un proveedor real sin validación.
const FIND = `SELECT u.id, u.correo_normalizado, u.habilitado, u.correo_verificado_en,
  r.codigo AS rol, c.hash_bcrypt, c.cambiado_en
  FROM usuarios u JOIN roles r ON r.id = u.rol_id
  JOIN credenciales c ON c.usuario_id = u.id WHERE u.correo_normalizado = ?`;
const denied = () => ({ status: 401, body: { error: 'Credenciales inválidas' } });
const unavailable = () => ({ status: 503, body: { error: 'Servicio no disponible' } });
// Identidad local al módulo; no acredita la seguridad de dependencias inyectadas.
const instances = new WeakSet();
function isTransactionalLogin(value) { return typeof value === 'function' && instances.has(value); }

function createTransactionalLogin({ manager, attempts, verifiedSession, passwordVerifier, now, randomBytes, permitirClienteNoVerificado = false } = {}) {
  if (!manager || typeof manager.run !== 'function' || !attempts ||
      typeof attempts.reserve !== 'function' || typeof attempts.confirm !== 'function' ||
      !verifiedSession || typeof verifiedSession.create !== 'function' || !passwordVerifier ||
      typeof passwordVerifier.verify !== 'function' ||
      typeof randomBytes !== 'function') throw new Error('Servicio no disponible');
  const reconciliation = createCommitReconciliation({ manager });
  function random(size) {
    const value = randomBytes(size);
    if (!Buffer.isBuffer(value) || value.length !== size) throw new Error();
    return value;
  }
  const login = async (body, context) => {
    const input = validate(body);
    if (!input) return { status: 400, body: { error: 'Datos inválidos' } };
    let stage = 'login_reserva';
    try {
      const attempt = { correo: input.correo, ip: context && context.ip, solicitudId: random(16) };
      const reservation = await manager.run((tx) => attempts.reserve(tx, attempt));
      if (!reservation || reservation.allowed !== true) {
        diagnostic('login_bloqueo_intentos');
        return denied();
      }
      const expiry = reservation.expiresAt;
      if (!(expiry instanceof Date) || !Number.isFinite(expiry.getTime())) throw new Error();
      stage = 'login_consulta_usuario';
      const lookup = await manager.run(async (tx) => {
        const result = await tx.execute(FIND, [input.correo]);
        if (!Array.isArray(result) || !Array.isArray(result[0]) || result[0].length > 1) throw new Error();
        const clock = await tx.execute(POST.utcNow, []);
        if (!Array.isArray(clock) || !Array.isArray(clock[0]) || clock[0].length !== 1 ||
            !clock[0][0] || !(clock[0][0].ahora_utc instanceof Date) ||
            !Number.isFinite(clock[0][0].ahora_utc.getTime())) throw new Error();
        return { row: result[0][0] || null, at: clock[0][0].ahora_utc.getTime() };
      });
      const { row, at: started } = lookup;
      if (started >= expiry.getTime()) throw new Error();
      stage = 'login_verificacion_bcrypt';
      const matched = await passwordVerifier.verify(input.contrasena, row ? row.hash_bcrypt : null);
      // Motivo del rechazo solo para diagnóstico local: la respuesta HTTP sigue siendo genérica.
      let rejection = null;
      if (!row) rejection = 'login_usuario_ausente';
      else if (matched !== true) rejection = 'login_clave_no_coincide';
      else if (row.correo_normalizado !== input.correo) rejection = 'login_correo_distinto';
      else if (!(row.habilitado === 1 || row.habilitado === true)) rejection = 'login_cuenta_inhabilitada';
      else if (!correoAdmisible(row.rol, row.correo_verificado_en, started, permitirClienteNoVerificado)) rejection = 'login_correo_no_verificado';
      else if (!['administrador', 'cajero', 'cliente', 'repartidor'].includes(row.rol)) rejection = 'login_rol_no_permitido';
      if (rejection) {
        // Solo la longitud en bytes: distingue espacios, saltos o caracteres
        // extra agregados por el teclado sin registrar la contraseña.
        diagnostic(rejection, null, rejection === 'login_clave_no_coincide'
          ? Buffer.byteLength(input.contrasena, 'utf8') : undefined);
        stage = 'login_confirmacion_fallo';
        await manager.run(async (tx) => {
          const result = await attempts.confirm(tx, attempt, 'fallido');
          if (!result || result.confirmed !== true) throw new Error();
        });
        return denied();
      }
      const sessionId = random(16);
      const renewalId = random(16);
      const secret = random(32).toString('base64url');
      const renewalHash = crypto.createHash('sha256').update(secret).digest();
      const expiresAt = new Date(started + 8 * 60 * 60 * 1000);
      const snapshot = { id: row.id, correo: row.correo_normalizado, hash: row.hash_bcrypt,
        rol: row.rol, cambiadoEn: row.cambiado_en };
      stage = 'login_sesion_transaccional';
      try {
        await manager.run(async (tx) => {
          const result = await verifiedSession.create(tx, { snapshot, attempt, reservationExpiresAt: expiry,
            sessionId, renewalId, renewalHash, expiresAt });
          if (!result || result.prepared !== true) throw new Error();
        });
      } catch (error) {
        diagnostic(stage, error);
        if (error && error.code === 'COMMIT_UNKNOWN') {
          await reconciliation.reconcileLogin({ sessionId, renewalId, correlationId: attempt.solicitudId });
        }
        return unavailable();
      }
      // Tras commit confirmado no se promete rollback: no divulgar credenciales vencidas.
      if (!await confirmPostcommit({ manager, sessionId, renewalId, renewalHash, userId: row.id,
        notBefore: new Date(started), deadline: expiry, expiresAt })) {
        diagnostic('login_validacion_postcommit');
        await reconciliation.reconcileLogin({ sessionId, renewalId, correlationId: attempt.solicitudId });
        return unavailable();
      }
      return { status: 200, body: { sessionId: sessionId.toString('hex'), userId: String(row.id),
        role: row.rol, renewal: secret, expiresAt } };
    } catch (error) { diagnostic(stage, error); return unavailable(); }
  };
  instances.add(login);
  return Object.freeze(login);
}

module.exports = { createTransactionalLogin, isTransactionalLogin, FIND };
