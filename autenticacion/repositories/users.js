'use strict';

const FIND_BY_EMAIL = `SELECT u.id, u.correo_normalizado, u.habilitado, u.correo_verificado_en,
  r.codigo AS rol, c.hash_bcrypt
  FROM usuarios u JOIN roles r ON r.id = u.rol_id
  JOIN credenciales c ON c.usuario_id = u.id WHERE u.correo_normalizado = ?`;

function createUsersRepository({ getConnection }) {
  return {
    async findByEmail(email) {
      let connection;
      try {
        if (typeof email !== 'string' || !email) throw new Error();
        connection = await getConnection();
        const [rows] = await connection.execute(FIND_BY_EMAIL, [email]);
        if (!Array.isArray(rows) || rows.length > 1) throw new Error();
        const row = rows[0];
        const user = row ? { id: row.id, correo: row.correo_normalizado, habilitado: row.habilitado === 1,
          verificado: row.correo_verificado_en != null, rol: row.rol, hash: row.hash_bcrypt } : null;
        connection.release();
        connection = null;
        return user;
      } catch (_) {
        if (connection) { try { connection.destroy(); } catch (_) {} }
        throw new Error('Repositorio no disponible');
      }
    }
  };
}

module.exports = { createUsersRepository };
