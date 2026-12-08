'use strict';

// Adaptador candidato aislado. No activa la venta: no reserva ni cobra.
const crypto = require('crypto');
const fail = (code) => { throw Object.assign(new Error('Operación no disponible'), { code }); };
function createVentaPreparacionStore({ pool, uuid = crypto.randomUUID } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  async function transaction(fn) {
    const c = await pool.getConnection(); let phase = 'begin';
    try { await c.beginTransaction(); phase = 'work'; const result = await fn(c); phase = 'commit'; await c.commit(); phase = 'done'; return result; }
    catch (e) { if (phase === 'work') { try { await c.rollback(); phase = 'rolledback'; } catch (_) {} } if (phase === 'commit') e.code = 'INCIERTO'; throw e; }
    finally { if (phase === 'done' || phase === 'rolledback') c.release(); else c.destroy(); }
  }
  async function query(c, sql, args) { const [rows] = await c.execute(sql, args); return rows; }
  function result(rows, actor, hash, clave) {
    if (!rows.length) return null;
    if (rows.length !== 1) fail('INVARIANTE');
    const r = rows[0];
    if (r.actorId !== actor.id || r.tipo !== 'venta' || !Buffer.isBuffer(r.hash) || !r.hash.equals(hash)) fail('CONFLICTO');
    if (!['pendiente', 'incierto', 'completado'].includes(r.estado)) fail('INVARIANTE');
    let resultado;
    if (r.estado === 'completado') {
      try { resultado = typeof r.resultado === 'string' ? JSON.parse(r.resultado) : r.resultado; } catch (_) { fail('INVARIANTE'); }
      if (!resultado) fail('INVARIANTE');
    }
    return { operacion: { clave, tipo: 'venta', estado: r.estado, ...(resultado ? { resultado } : {}) } };
  }
  const select = 'SELECT CAST(actor_id AS CHAR) actorId,tipo,solicitud_hash hash,estado,resultado FROM rf09_operaciones WHERE clave=?';
  return Object.freeze({
    async buscar({ actor, clave, hash }) { return transaction(async (c) => result(await query(c, select, [clave]), actor, hash, clave)); },
    async preparar({ actor, clave, solicitud, hash, cotizacion }) {
      return transaction(async (c) => {
        try {
          await query(c, `INSERT INTO rf09_operaciones (clave,actor_id,tipo,solicitud_hash,estado,creado_en) VALUES (?,?,'venta',?,'pendiente',UTC_TIMESTAMP(6))`, [clave, actor.id, hash]);
        } catch (error) {
          if (!error || error.code !== 'ER_DUP_ENTRY') throw error;
          const prior = result(await query(c, `${select} FOR UPDATE`, [clave]), actor, hash, clave);
          if (!prior) fail('INVARIANTE');
          return prior;
        }
        const boxes = await query(c, `SELECT CAST(cajero_id AS CHAR) cajeroId,estado FROM rf09_cajas WHERE id=? FOR UPDATE`, [solicitud.cajaId]);
        if (!Array.isArray(boxes) || !boxes.length) fail('NO_EXISTE');
        if (boxes.length !== 1) fail('INVARIANTE');
        if (boxes[0].cajeroId !== actor.id) fail('DENEGADO');
        if (boxes[0].estado !== 'abierta') fail('CONFLICTO');
        const id = uuid();
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) fail('INVARIANTE');
        await query(c, `INSERT INTO rf09_ventas (id,caja_id,estado,total_centavos,creada_en,clave,cajero_id,solicitud,cotizacion) VALUES (?,?,'pendiente',?,UTC_TIMESTAMP(6),?,?,?,?)`, [id, solicitud.cajaId, cotizacion.totalCentavos, clave, actor.id, JSON.stringify(solicitud), JSON.stringify(cotizacion)]);
        await query(c, `INSERT INTO rf09_auditoria_venta (venta_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,'preparacion','venta presencial',UTC_TIMESTAMP(6))`, [id, actor.id]);
        return { operacion: { clave, tipo: 'venta', estado: 'pendiente' } };
      });
    }
  });
}
module.exports = { createVentaPreparacionStore };
