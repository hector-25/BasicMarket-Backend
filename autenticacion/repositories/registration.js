'use strict';

const GENERIC = 'Registro no disponible';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_ID = /^[1-9][0-9]{0,19}$/;

class DuplicateEmailError extends Error {}

function text(value, max) {
  return typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;
}

// Alta de cliente con una identidad MySQL distinta (`bm_auth_registro`).
// La barrera real es el trigger `trg_usuarios_registro_solo_cliente`: aunque
// Node enviara un rol distinto, la base lo rechaza.
function createRegistrationRepository({ getConnection, now = () => new Date() } = {}) {
  if (typeof getConnection !== 'function' || typeof now !== 'function') throw new Error(GENERIC);

  async function withTransaction(work) {
    let connection;
    try {
      connection = await getConnection();
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      connection.release();
      connection = null;
      return result;
    } catch (error) {
      if (connection) {
        try { await connection.rollback(); } catch (_) { /* sin detalle */ }
        try { connection.destroy(); } catch (_) { /* sin detalle */ }
      }
      if (error instanceof DuplicateEmailError) throw error;
      throw new Error(GENERIC);
    }
  }

  return {
    async createClient({ nombre, apellido, correo, telefono, hash, codigoHmac, claveVersion, expiraEn, correlationId } = {}) {
      const nombreOk = text(nombre, 100);
      const apellidoOk = text(apellido, 100);
      const correoOk = typeof correo === 'string' && correo.length <= 254 && EMAIL.test(correo) ? correo : null;
      const telefonoOk = text(telefono, 32);
      if (!nombreOk || !apellidoOk || !correoOk || !telefonoOk ||
          typeof hash !== 'string' || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash) ||
          !Buffer.isBuffer(codigoHmac) || codigoHmac.length !== 32 ||
          !Number.isInteger(claveVersion) || claveVersion < 1 ||
          !(expiraEn instanceof Date) || Number.isNaN(expiraEn.getTime())) throw new Error(GENERIC);

      return withTransaction(async (connection) => {
        const [roles] = await connection.execute('SELECT id FROM roles WHERE codigo = ?', ['cliente']);
        if (!Array.isArray(roles) || roles.length !== 1) throw new Error(GENERIC);
        const rolId = roles[0].id;

        const [existing] = await connection.execute(
          'SELECT id FROM usuarios WHERE correo_normalizado = ?', [correo]);
        if (Array.isArray(existing) && existing.length > 0) throw new DuplicateEmailError();

        const at = now();
        const [user] = await connection.execute(
          `INSERT INTO usuarios (rol_id, nombre, apellido, correo_normalizado, telefono,
             correo_verificado_en, habilitado, creado_en, actualizado_en)
           VALUES (?, ?, ?, ?, ?, NULL, TRUE, ?, ?)`,
          [rolId, nombreOk, apellidoOk, correo, telefonoOk, at, at]);
        const usuarioId = String(user.insertId);
        if (!USER_ID.test(usuarioId)) throw new Error(GENERIC);

        await connection.execute(
          'INSERT INTO credenciales (usuario_id, hash_bcrypt, cambiado_en) VALUES (?, ?, ?)',
          [usuarioId, hash, at]);

        const [verification] = await connection.execute(
          `INSERT INTO verificaciones_email
             (usuario_id, codigo_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en)
           VALUES (?, ?, ?, 0, ?, ?)`,
          [usuarioId, codigoHmac, claveVersion, at, expiraEn]);
        const verificacionId = String(verification.insertId);

        await connection.execute(
          'INSERT INTO envios_verificacion (usuario_id, verificacion_id, solicitado_en) VALUES (?, ?, ?)',
          [usuarioId, verificacionId, at]);

        await connection.execute(
          `INSERT INTO auditoria_autenticacion
             (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
           VALUES (NULL, ?, 'registro_cliente', 'exito', NULL, ?, ?)`,
          [usuarioId, correlationId ? Buffer.from(correlationId, 'hex') : null, at]);

        return { usuarioId, verificacionId };
      });
    }
  };
}

module.exports = { createRegistrationRepository, DuplicateEmailError };
