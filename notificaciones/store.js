'use strict';

// Persistencia del outbox de notificaciones. La clave idempotente se calcula en
// el notificador (pedido+evento+destinatario+canal) y es la única forma de
// evitar duplicados: repetir un evento devuelve la fila existente sin enviar.
const COLUMNS = `pedido_id pedidoId,CAST(cliente_id AS CHAR) clienteId,evento,canal,estado,asunto,mensaje,
 DATE_FORMAT(creada_en,'%Y-%m-%dT%H:%i:%s.%fZ') creadaEn`;

function createNotificacionStore(pool) {
  if (!pool || typeof pool.execute !== 'function') throw new Error('Repositorio no disponible');
  return Object.freeze({
    async registrar({ clave, pedidoId, clienteId, evento, canal, asunto, mensaje }) {
      const [result] = await pool.execute(
        `INSERT INTO notificaciones (clave,pedido_id,cliente_id,evento,canal,estado,asunto,mensaje,creada_en,actualizada_en)
         VALUES (?,?,?,?,?,'pendiente',?,?,UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))
         ON DUPLICATE KEY UPDATE clave=clave`, [clave, pedidoId, clienteId, evento, canal, asunto, mensaje]);
      if (result && result.affectedRows === 1) return { nueva: true, estado: 'pendiente' };
      const [rows] = await pool.execute('SELECT estado FROM notificaciones WHERE clave=?', [clave]);
      if (!Array.isArray(rows) || rows.length !== 1) throw new Error('Estado no disponible');
      return { nueva: false, estado: rows[0].estado };
    },
    async marcar(clave, estado) {
      if (!['simulada', 'fallida'].includes(estado)) throw new Error('Estado inválido');
      const [result] = await pool.execute('UPDATE notificaciones SET estado=?,actualizada_en=UTC_TIMESTAMP(6) WHERE clave=?', [estado, clave]);
      if (!result || result.affectedRows > 1) throw new Error('Actualización inválida');
      return true;
    },
    async listar(clienteId, limite) {
      const [rows] = await pool.execute(
        `SELECT ${COLUMNS} FROM notificaciones WHERE cliente_id=? ORDER BY creada_en DESC,clave DESC LIMIT ${limite}`,
        [clienteId]);
      return Array.isArray(rows) ? rows : [];
    }
  });
}

module.exports = { createNotificacionStore, COLUMNS };
