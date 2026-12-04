'use strict';

const ID = /^[1-9][0-9]{0,19}$/;
const ROLES = ['administrador', 'cajero', 'repartidor', 'cliente'];
const COLUMNS = 'CAST(u.id AS CHAR) id,u.nombre,u.apellido,u.correo_normalizado correo,u.telefono,r.codigo rol,u.habilitado';

function createUsuariosAdmin(pool) {
  if (!pool) throw new Error('Repositorio no disponible');
  const view = (row) => ({ id: row.id, nombre: row.nombre, apellido: row.apellido, correo: row.correo,
    telefono: row.telefono, rol: row.rol, habilitado: row.habilitado === 1 || row.habilitado === true });
  return {
    async resumen() {
      const [rows] = await pool.execute('SELECT CAST(COUNT(*) AS CHAR) total FROM usuarios', []);
      if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0].total !== 'string' ||
          !/^(0|[1-9][0-9]*)$/.test(rows[0].total) || BigInt(rows[0].total) > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Conteo no disponible');
      return { status: 200, body: { total: Number(rows[0].total) } };
    },
    async listar(query) {
      if (!query || Object.keys(query).some((k) => !['q', 'rol', 'estado'].includes(k)) ||
          (query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 150)) ||
          (query.rol !== undefined && !ROLES.includes(query.rol)) ||
          (query.estado !== undefined && !['activo', 'inactivo'].includes(query.estado))) return { status: 400, body: { error: 'Datos inválidos' } };
      const filters = []; const params = [];
      if (query.q) { filters.push("(u.nombre LIKE ? ESCAPE '=' OR u.apellido LIKE ? ESCAPE '=' OR u.correo_normalizado LIKE ? ESCAPE '=')");
        const q = `%${query.q.replace(/[=%_]/g, '=$&')}%`; params.push(q, q, q); }
      if (query.rol !== undefined) { filters.push('r.codigo=?'); params.push(query.rol); }
      if (query.estado !== undefined) { filters.push('u.habilitado=?'); params.push(query.estado === 'activo' ? 1 : 0); }
      const [rows] = await pool.execute(`SELECT ${COLUMNS} FROM usuarios u JOIN roles r ON r.id=u.rol_id${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''} ORDER BY u.id`, params);
      return { status: 200, body: { usuarios: rows.map(view) } };
    },
    async obtener(id) {
      if (typeof id !== 'string' || !ID.test(id) || BigInt(id) > 18446744073709551615n) return { status: 400, body: { error: 'Datos inválidos' } };
      const [rows] = await pool.execute(`SELECT ${COLUMNS} FROM usuarios u JOIN roles r ON r.id=u.rol_id WHERE u.id=?`, [id]);
      return rows.length === 1 ? { status: 200, body: { usuario: view(rows[0]) } } : { status: 404, body: { error: 'No encontrado' } };
    }
  };
}
module.exports = { createUsuariosAdmin };
