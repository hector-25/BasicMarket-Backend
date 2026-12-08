'use strict';

function createAuditoria(pool) {
  if (!pool || typeof pool.execute !== 'function') throw new Error('Configuración inválida');
  return Object.freeze({
    async registrar({ actorId, accion, desde, hasta }) {
      if (typeof actorId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(actorId) || !['consultar', 'exportar'].includes(accion)) throw new Error('Auditoría inválida');
      const [result] = await pool.execute('INSERT INTO auditoria_reportes (actor_id,accion,desde,hasta,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [actorId, accion, desde, hasta]);
      if (!result || result.affectedRows !== 1) throw new Error('Auditoría no disponible');
    }
  });
}
module.exports = { createAuditoria };
