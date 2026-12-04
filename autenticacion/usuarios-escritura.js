'use strict';
const bcrypt = require('bcrypt');
const { passwordPolicy } = require('./services/password-policy');
const { BCRYPT_COST } = require('./config/security');
const ID = /^[1-9][0-9]{0,19}$/;
const MAX = 18446744073709551615n;
const validId = (id) => typeof id === 'string' && ID.test(id) && BigInt(id) <= MAX;
const validText = (v, max) => typeof v === 'string' && v === v.trim() && v.length > 0 && v.length <= max;
const phone = (v) => validText(v, 32) && v.length >= 6 && /^[0-9+() -]+$/.test(v);
const invalid = () => ({ status: 400, body: { error: 'Datos inválidos' } });
const conflict = () => ({ status: 409, body: { error: 'Conflicto' } });
const unavailable = () => ({ status: 503, body: { error: 'Servicio no disponible' } });
const missing = () => ({ status: 404, body: { error: 'No encontrado' } });
const denied = () => ({ status: 403, body: { error: 'Acceso denegado' } });
async function query(tx, sql, args = []) { const [rows] = await tx.execute(sql, args); return rows; }
function createUsuariosEscritura({ manager, hash = bcrypt.hash } = {}) {
  if (!manager || typeof manager.run !== 'function' || typeof hash !== 'function') throw new Error('Servicio no disponible');
  async function lockAdmins(tx, actor) {
    const rows = await query(tx, "SELECT CAST(u.id AS CHAR) id FROM usuarios u JOIN roles r ON r.id=u.rol_id WHERE r.codigo='administrador' AND u.habilitado=1 ORDER BY u.id FOR UPDATE OF u FOR SHARE OF r", []);
    if (!Array.isArray(rows)) throw new Error('Servicio no disponible');
    return rows.some((r) => r.id === actor.id) ? rows : null;
  }
  const actorValid = (a) => a && a.rol === 'administrador' && validId(a.id);
  return {
    async crear(actor, b) {
      if (!actorValid(actor)) return denied();
      if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).sort().join(',') !== 'apellido,contrasena,correo,nombre,rol,telefono' ||
        !validText(b.nombre, 100) || !validText(b.apellido, 100) || !phone(b.telefono) || typeof b.correo !== 'string' ||
        b.correo !== b.correo.trim().toLowerCase() || b.correo.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.correo) ||
        !['cajero', 'repartidor'].includes(b.rol) || !passwordPolicy(b.contrasena)) return invalid();
      try {
        const digest = await hash(b.contrasena, BCRYPT_COST);
        return await manager.run(async (tx) => {
          if (!await lockAdmins(tx, actor)) return denied();
          const roles = await query(tx, 'SELECT id FROM roles WHERE codigo=?', [b.rol]);
          if (!Array.isArray(roles) || roles.length !== 1) throw new Error('Rol no disponible');
          const existing = await query(tx, 'SELECT id FROM usuarios WHERE correo_normalizado=?', [b.correo]);
          if (existing.length) return conflict();
          await query(tx, 'INSERT INTO usuarios (rol_id,nombre,apellido,correo_normalizado,telefono,correo_verificado_en,habilitado,creado_en,actualizado_en) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6),1,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))', [roles[0].id, b.nombre, b.apellido, b.correo, b.telefono]);
          const ids = await query(tx, 'SELECT CAST(LAST_INSERT_ID() AS CHAR) id', []);
          if (!Array.isArray(ids) || ids.length !== 1 || !validId(ids[0].id)) throw new Error('Identidad no disponible');
          const id = ids[0].id;
          await query(tx, 'INSERT INTO credenciales (usuario_id,hash_bcrypt,cambiado_en) VALUES (?,?,UTC_TIMESTAMP(6))', [id, digest]);
          const user = { id, nombre: b.nombre, apellido: b.apellido, correo: b.correo, telefono: b.telefono, rol: b.rol, habilitado: true };
          await query(tx, 'INSERT INTO auditoria_usuarios_admin (actor_id,sujeto_id,accion,anterior,nueva,motivo,ocurrido_en) VALUES (?,?,?,NULL,?,?,UTC_TIMESTAMP(6))', [actor.id, id, 'crear', JSON.stringify(user), 'alta de personal']);
          return { status: 201, body: { usuario: user } };
        });
      } catch (_) { return unavailable(); }
    },
    async editar(actor, id, b) {
      if (!actorValid(actor)) return denied();
      if (!validId(id) || !b || typeof b !== 'object' || Array.isArray(b) ||
        Object.keys(b).some((k) => !['nombre', 'apellido', 'telefono', 'habilitado', 'motivo'].includes(k)) ||
        !validText(b.motivo, 500) || Object.keys(b).length < 2 ||
        (Object.hasOwn(b, 'nombre') && !validText(b.nombre, 100)) ||
        (Object.hasOwn(b, 'apellido') && !validText(b.apellido, 100)) ||
        (Object.hasOwn(b, 'telefono') && !phone(b.telefono)) ||
        (Object.hasOwn(b, 'habilitado') && typeof b.habilitado !== 'boolean')) return invalid();
      if (actor.id === id && b.habilitado === false) return conflict();
      try {
        return await manager.run(async (tx) => {
          const admins = await lockAdmins(tx, actor);
          if (!admins) return denied();
          const rows = await query(tx, 'SELECT CAST(u.id AS CHAR) id,u.nombre,u.apellido,u.telefono,u.correo_normalizado correo,u.habilitado,r.codigo rol FROM usuarios u JOIN roles r ON r.id=u.rol_id WHERE u.id=? FOR UPDATE OF u FOR SHARE OF r', [id]);
          if (!Array.isArray(rows) || rows.length === 0) return missing();
          if (rows.length !== 1) throw new Error('Invariante');
          const r = rows[0];
          const before = { id: r.id, nombre: r.nombre, apellido: r.apellido, telefono: r.telefono, correo: r.correo, rol: r.rol, habilitado: r.habilitado === 1 || r.habilitado === true };
          if (before.rol === 'administrador' && before.habilitado && b.habilitado === false && admins.length <= 1) return conflict();
          const after = { ...before, nombre: b.nombre === undefined ? before.nombre : b.nombre, apellido: b.apellido === undefined ? before.apellido : b.apellido, telefono: b.telefono === undefined ? before.telefono : b.telefono, habilitado: b.habilitado === undefined ? before.habilitado : b.habilitado };
         await query(tx, 'UPDATE usuarios SET nombre=?,apellido=?,telefono=?,habilitado=?,actualizado_en=UTC_TIMESTAMP(6) WHERE id=?', [after.nombre, after.apellido, after.telefono, after.habilitado, id]);
          if (before.habilitado && !after.habilitado) {
            await query(tx, 'UPDATE sesiones SET revocada_en=UTC_TIMESTAMP(6) WHERE usuario_id=? AND revocada_en IS NULL', [id]);
            await query(tx, 'UPDATE renovaciones_sesion r JOIN sesiones s ON s.id=r.sesion_id SET r.revocada_en=UTC_TIMESTAMP(6) WHERE s.usuario_id=? AND r.revocada_en IS NULL', [id]);
          }
          await query(tx, 'INSERT INTO auditoria_usuarios_admin (actor_id,sujeto_id,accion,anterior,nueva,motivo,ocurrido_en) VALUES (?,?,?,?,?,?,UTC_TIMESTAMP(6))', [actor.id, id, 'editar', JSON.stringify(before), JSON.stringify(after), b.motivo]);
          return { status: 200, body: { usuario: after } };
        });
      } catch (_) { return unavailable(); }
    }
  };
}
module.exports = { createUsuariosEscritura };
