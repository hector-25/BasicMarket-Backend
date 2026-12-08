'use strict';

// Adaptador candidato, no conectado al servidor. Reutiliza la guardia histórica:
// no es seguro exponerlo hasta cerrar consumo/liberación por rutas históricas.
function fail(code) { throw Object.assign(new Error(code), { code }); }
function one(value) { if (!value || value.affectedRows !== 1) fail('INTEGRIDAD'); }
function json(value) {
  try { const result = typeof value === 'string' ? JSON.parse(value) : value; if (!result || typeof result !== 'object' || Array.isArray(result)) fail('INTEGRIDAD'); return result; }
  catch (_) { fail('INTEGRIDAD'); }
}
function createVentaPresencialMysql(pool) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  async function transaction(work) {
    const conn = await pool.getConnection(); let phase = 'begin';
    const execute = async (sql, params = []) => (await conn.execute(sql, params))[0];
    const tx = {
      async lockReserva(id) {
        // La vista verifica que el trigger histórico de liberación esté activo.
        const guard = await execute("SELECT nombre FROM vista_guardia_cobro WHERE nombre='reservas_stock_guardia_cobro_bu'");
        if (!Array.isArray(guard) || guard.length !== 1) fail('NO_DISPONIBLE');
        const presencialTrigger = await execute("SELECT nombre FROM vista_guardia_venta_presencial WHERE nombre='reservas_venta_presencial_guardia_bu'");
        if (!Array.isArray(presencialTrigger) || presencialTrigger.length !== 1) fail('NO_DISPONIBLE');
        const rows = await execute('SELECT estado,motivo,resultado,CAST(actor_id AS CHAR) actorId FROM reservas_stock WHERE id=? FOR UPDATE', [id]);
        if (!Array.isArray(rows) || rows.length > 1) fail('INTEGRIDAD');
        if (!rows.length) return null;
        const guards = await execute('SELECT reserva_id FROM reservas_stock_guardia_cobro WHERE reserva_id=?', [id]);
        const presencial = await execute('SELECT reserva_id,CAST(actor_id AS CHAR) actorId FROM reservas_venta_presencial_guardia WHERE reserva_id=?', [id]);
        if (!Array.isArray(guards) || guards.length > 1 || !Array.isArray(presencial) || presencial.length > 1 || guards.length !== presencial.length) fail('INTEGRIDAD');
        const actorId = rows[0].actorId;
        if (typeof actorId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(actorId) || BigInt(actorId) > 18446744073709551615n ||
            (presencial.length && presencial[0].actorId !== actorId)) fail('INTEGRIDAD');
        return { id, actorId, estado: rows[0].estado, motivo: rows[0].motivo, resultado: json(rows[0].resultado), protegida: guards.length === 1 };
      },
      async vigente(id) {
        const rows = await execute("SELECT CASE WHEN estado='reservada' AND vence_en>UTC_TIMESTAMP(6) THEN 1 ELSE 0 END vigente FROM reservas_stock WHERE id=?", [id]);
        if (!Array.isArray(rows) || rows.length !== 1 || ![0, 1, '0', '1'].includes(rows[0].vigente)) fail('INTEGRIDAD');
        return rows[0].vigente === 1 || rows[0].vigente === '1';
      },
      async insertarProteccion(id, actorId) {
        one(await execute('INSERT INTO reservas_stock_guardia_cobro (reserva_id) VALUES (?)', [id]));
        one(await execute('INSERT INTO reservas_venta_presencial_guardia (reserva_id,actor_id) VALUES (?,?)', [id, actorId]));
        one(await execute('INSERT INTO auditoria (actor_id,accion,entidad,entidad_id,antes,despues,motivo) SELECT ?,?,?,producto_id,?,?,? FROM reservas_stock_items WHERE reserva_id=? ORDER BY producto_id LIMIT 1', [actorId, 'proteger_cobro', 'inventario', null, JSON.stringify({ reservaId: id, protegida: true }), 'venta_presencial', id]));
      },
      async consumir(row, actorId) {
        const items = await execute('SELECT CAST(producto_id AS CHAR) productoId,cantidad FROM reservas_stock_items WHERE reserva_id=? ORDER BY producto_id', [row.id]);
        if (!Array.isArray(items) || !items.length) fail('INTEGRIDAD');
        let previous = 0n;
        for (const item of items) {
          if (typeof item.productoId !== 'string' || !/^[1-9][0-9]*$/.test(item.productoId) || BigInt(item.productoId) <= previous || !Number.isSafeInteger(item.cantidad) || item.cantidad < 1) fail('INTEGRIDAD');
          previous = BigInt(item.productoId);
          const products = await execute('SELECT id FROM productos WHERE id=? FOR UPDATE', [item.productoId]);
          const inventory = await execute('SELECT disponible,reservado FROM inventario WHERE producto_id=? FOR UPDATE', [item.productoId]);
          if (!Array.isArray(products) || products.length !== 1 || !Array.isArray(inventory) || inventory.length !== 1) fail('INTEGRIDAD');
          const { disponible, reservado } = inventory[0];
          if (!Number.isSafeInteger(disponible) || disponible < 0 || !Number.isSafeInteger(reservado) || reservado < item.cantidad) fail('INTEGRIDAD');
          one(await execute('UPDATE inventario SET reservado=? WHERE producto_id=? AND disponible=? AND reservado=?', [reservado - item.cantidad, item.productoId, disponible, reservado]));
          one(await execute('INSERT INTO reservas_stock_historial (reserva_id,producto_id,accion,actor_id,motivo,fecha) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6))', [row.id, item.productoId, 'consumir', actorId, 'venta_presencial']));
          one(await execute('INSERT INTO auditoria (actor_id,accion,entidad,entidad_id,antes,despues,motivo) VALUES (?,?,?,?,?,?,?)', [actorId, 'consumir', 'inventario', item.productoId, JSON.stringify({ reservaId: row.id, disponible, reservado }), JSON.stringify({ reservaId: row.id, disponible, reservado: reservado - item.cantidad }), 'venta_presencial']));
        }
        // La consulta HMAC se realizó antes de entrar en la transacción, y el
        // marcador y reserva siguen bloqueados. Ambas escrituras son atómicas.
        one(await execute('INSERT INTO reservas_venta_presencial_pago_verificado (reserva_id) VALUES (?)', [row.id]));
        const result = { ...row.resultado, estado: 'consumida' };
        if (result.id !== row.id) fail('INTEGRIDAD');
        one(await execute("UPDATE reservas_stock SET estado='consumida',resultado=? WHERE id=? AND estado='reservada'", [JSON.stringify(result), row.id]));
        return result;
      }
    };
    try {
      await conn.beginTransaction(); phase = 'work';
      const result = await work(tx);
      phase = 'commit'; await conn.commit(); phase = 'done'; return result;
    } catch (e) {
      if (phase === 'work') { try { await conn.rollback(); phase = 'rolledback'; } catch (_) {} }
      if (phase === 'commit') fail('COMMIT_INCIERTO');
      throw e;
    } finally { if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy(); }
  }
  return Object.freeze({ transaction });
}
module.exports = { createVentaPresencialMysql };
