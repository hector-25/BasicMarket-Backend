'use strict';

// El pool debe apuntar exclusivamente a la primaria de Catálogo. No se crea aquí.
function failure(code) { const e = new Error(code); e.code = code; return e; }
function one(result) { if (!result || result.affectedRows !== 1) throw failure('INTEGRIDAD'); }
function parseJson(value) {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw failure('INTEGRIDAD');
    return parsed;
  } catch (_) { throw failure('INTEGRIDAD'); }
}
function createMysqlReservasStore(pool) {
  if (!pool || typeof pool.getConnection !== 'function') throw failure('NO_DISPONIBLE');
  const execute = async (conn, sql, params = []) => (await conn.execute(sql, params))[0];
  const readReservation = async (conn, id, lock) => {
    const rows = await execute(conn, `SELECT estado,metodo,resultado FROM reservas_stock WHERE id=?${lock ? ' FOR UPDATE' : ''}`, [id]);
    if (!Array.isArray(rows) || rows.length > 1) throw failure('INTEGRIDAD');
    if (!rows.length) return null;
    const items = await execute(conn, 'SELECT CAST(producto_id AS CHAR) productoId,cantidad,CAST(precio AS CHAR) precio FROM reservas_stock_items WHERE reserva_id=? ORDER BY producto_id', [id]);
    if (!Array.isArray(items) || !items.length) throw failure('INTEGRIDAD');
    return { id, estado: rows[0].estado, metodo: rows[0].metodo, result: parseJson(rows[0].resultado), items };
  };
  const makeTx = (conn) => {
    const pending = new Set();
    const tx = {
      async claim(id, hash) {
        try {
          one(await execute(conn, 'INSERT INTO reservas_stock_claims (id,contenido_hash,resultado) VALUES (?,UNHEX(?),NULL)', [id, hash]));
          pending.add(id);
          return null;
        } catch (e) {
          if (e.code !== 'ER_DUP_ENTRY') throw e;
          const rows = await execute(conn, 'SELECT LOWER(HEX(contenido_hash)) hash,resultado FROM reservas_stock_claims WHERE id=? FOR UPDATE', [id]);
          if (!Array.isArray(rows) || rows.length !== 1 || !rows[0].resultado) throw failure('INTEGRIDAD');
          return { hash: rows[0].hash, result: parseJson(rows[0].resultado) };
        }
      },
      async finishClaim(id, hash, result) {
        one(await execute(conn, 'UPDATE reservas_stock_claims SET resultado=? WHERE id=? AND contenido_hash=UNHEX(?) AND resultado IS NULL', [JSON.stringify(result), id, hash]));
        pending.delete(id);
      },
      async lockProduct(id) {
        // Productos primero, luego inventario; cada ID es bloqueado en orden por el servicio.
        const products = await execute(conn, 'SELECT activo,CAST(precio AS CHAR) precio FROM productos WHERE id=? FOR UPDATE', [id]);
        if (!Array.isArray(products) || products.length > 1) throw failure('INTEGRIDAD');
        if (!products.length) return null;
        const inventory = await execute(conn, 'SELECT disponible,reservado FROM inventario WHERE producto_id=? FOR UPDATE', [id]);
        if (!Array.isArray(inventory) || inventory.length !== 1) throw failure('INTEGRIDAD');
        if (![0, 1].includes(products[0].activo)) throw failure('INTEGRIDAD');
        return { activo: products[0].activo === 1, precio: products[0].precio, ...inventory[0] };
      },
      async createReservation(data, hash, minutes, items) {
        const result = { id: data.id, estado: 'reservada', metodo: data.metodo, items: items.map(({ productoId, cantidad, precio }) => ({ productoId, cantidad, precio })) };
        one(await execute(conn, `INSERT INTO reservas_stock (id,contenido_hash,metodo,estado,actor_id,motivo,creada_en,vence_en,resultado)
          VALUES (?,UNHEX(?),?,'reservada',?,?,UTC_TIMESTAMP(6),DATE_ADD(UTC_TIMESTAMP(6),INTERVAL ? MINUTE),?)`, [data.id, hash, data.metodo, data.actorId, data.motivo, minutes, JSON.stringify(result)]));
        for (const item of items) one(await execute(conn, 'INSERT INTO reservas_stock_items (reserva_id,producto_id,cantidad,precio) VALUES (?,?,?,?)', [data.id, item.productoId, item.cantidad, item.precio]));
        return result;
      },
      async changeInventory(data, item, action) {
        const delta = action === 'reservar' ? -item.cantidad : action === 'liberar' ? item.cantidad : action === 'consumir' ? 0 : null;
        const reservedDelta = action === 'reservar' ? item.cantidad : -item.cantidad;
        if (delta === null) throw failure('INTEGRIDAD');
        const after = item.disponible + delta; const reservedAfter = item.reservado + reservedDelta;
        if (![after, reservedAfter].every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 2147483647)) throw failure('INTEGRIDAD');
        one(await execute(conn, 'UPDATE inventario SET disponible=?,reservado=? WHERE producto_id=? AND disponible=? AND reservado=?', [after, reservedAfter, item.productoId, item.disponible, item.reservado]));
        one(await execute(conn, 'INSERT INTO reservas_stock_historial (reserva_id,producto_id,accion,actor_id,motivo,fecha) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6))', [data.id, item.productoId, action, data.actorId, data.motivo]));
        const before = { reservaId: data.id, disponible: item.disponible, reservado: item.reservado };
        const next = { reservaId: data.id, disponible: after, reservado: reservedAfter };
        one(await execute(conn, 'INSERT INTO auditoria (actor_id,accion,entidad,entidad_id,antes,despues,motivo) VALUES (?,?,?,?,?,?,?)', [data.actorId, action, 'inventario', item.productoId, JSON.stringify(before), JSON.stringify(next), data.motivo]));
      },
      // Vencimiento automático: la auditoría humana exige actor_id y no debe
      // atribuirse a una persona. Se escribe en una tabla de sistema explícita.
      async changeInventorySistema(data, item, action) {
        if (action !== 'liberar') throw failure('INTEGRIDAD');
        const after = item.disponible + item.cantidad; const reservedAfter = item.reservado - item.cantidad;
        if (![after, reservedAfter].every((v) => Number.isSafeInteger(v) && v >= 0 && v <= 2147483647)) throw failure('INTEGRIDAD');
        one(await execute(conn, 'UPDATE inventario SET disponible=?,reservado=? WHERE producto_id=? AND disponible=? AND reservado=?', [after, reservedAfter, item.productoId, item.disponible, item.reservado]));
        one(await execute(conn, 'INSERT INTO reservas_stock_historial_sistema (reserva_id,producto_id,accion,actor_sistema,motivo,fecha) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6))', [data.id, item.productoId, action, data.actorSistema, data.motivo]));
      },
      async lockExpired(limite) {
        const rows = await execute(conn, "SELECT id FROM reservas_stock WHERE estado='reservada' AND vence_en IS NOT NULL AND vence_en<=UTC_TIMESTAMP(6) ORDER BY vence_en,id LIMIT ? FOR UPDATE SKIP LOCKED", [limite]);
        if (!Array.isArray(rows)) throw failure('INTEGRIDAD');
        return rows.map((row) => row.id);
      },
      async transitionSistema(reservation, action, actor) {
        if (action !== 'liberar') throw failure('INTEGRIDAD');
        const result = { ...reservation.result, estado: 'liberada' };
        one(await execute(conn, `UPDATE reservas_stock SET estado='liberada',resultado=? WHERE id=? AND estado='reservada' AND vence_en IS NOT NULL AND vence_en<=UTC_TIMESTAMP(6)`, [JSON.stringify(result), reservation.id]));
        // El movimiento por producto ya quedó registrado por changeInventorySistema.
        return result;
      },
      lockReservation: (id) => readReservation(conn, id, true),
      async isExpired(reservation) {
        const rows = await execute(conn, "SELECT CASE WHEN vence_en IS NULL AND metodo='efectivo' AND estado='confirmada' THEN 0 WHEN vence_en IS NULL THEN 2 WHEN vence_en<=UTC_TIMESTAMP(6) THEN 1 ELSE 0 END vencida FROM reservas_stock WHERE id=?", [reservation.id]);
        if (!Array.isArray(rows) || rows.length !== 1 || ![0, 1, '0', '1'].includes(rows[0].vencida)) throw failure('INTEGRIDAD');
        return rows[0].vencida === 1 || rows[0].vencida === '1';
      },
      async transition(reservation, action, actor) {
        const state = { liberar: 'liberada', consumir: 'consumida', confirmar: 'confirmada' }[action];
        if (!state) throw failure('INTEGRIDAD');
        const result = { ...reservation.result, estado: state };
        // Comprobación al instante de la escritura evita confirmar tras el vencimiento.
        const expiry = action === 'liberar' ? '' : " AND (vence_en>UTC_TIMESTAMP(6) OR (vence_en IS NULL AND metodo='efectivo' AND estado='confirmada'))";
        const clear = action === 'confirmar' ? ',vence_en=NULL' : '';
        one(await execute(conn, `UPDATE reservas_stock SET estado=?,resultado=?${clear} WHERE id=? AND estado=?${expiry}`, [state, JSON.stringify(result), reservation.id, reservation.estado]));
        if (action === 'confirmar') {
          for (const item of reservation.items) {
            one(await execute(conn, 'INSERT INTO reservas_stock_historial (reserva_id,producto_id,accion,actor_id,motivo,fecha) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6))', [reservation.id, item.productoId, action, actor.actorId, actor.motivo]));
            one(await execute(conn, 'INSERT INTO auditoria (actor_id,accion,entidad,entidad_id,antes,despues,motivo) VALUES (?,?,?,?,?,?,?)', [actor.actorId, action, 'inventario', item.productoId, JSON.stringify({ reservaId: reservation.id, estado: reservation.estado }), JSON.stringify({ reservaId: reservation.id, estado: state }), actor.motivo]));
          }
        }
        return result;
      }
    };
    return { tx, assertComplete: () => { if (pending.size) throw failure('INTEGRIDAD'); } };
  };
  async function transaction(work) {
    const conn = await pool.getConnection();
    let started = false; let committing = false; let reusable = true;
    try {
      await conn.beginTransaction(); started = true;
      const context = makeTx(conn);
      const result = await work(context.tx);
      context.assertComplete();
      committing = true; await conn.commit(); committing = false;
      return result;
    } catch (e) {
      if (!started || committing) reusable = false;
      else { try { await conn.rollback(); } catch (_) { reusable = false; } }
      if (committing) throw failure('COMMIT_INCIERTO');
      throw e;
    } finally { if (reusable) conn.release(); else conn.destroy(); }
  }
  return Object.freeze({
    transaction,
    // Lectura de ambas tablas bajo snapshot consistente de primaria.
    get: (id) => transaction(async (tx) => {
      const reservation = await tx.lockReservation(id);
      return reservation ? { ...reservation.result, estado: reservation.estado } : null;
    })
  });
}
module.exports = { createMysqlReservasStore };
