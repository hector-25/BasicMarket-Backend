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
  // Distingue el esquema con migración 008 del esquema legacy. Solo hay dos
  // estados aceptables: ambos objetos presentes (guardia activa) o ambos
  // ausentes (legacy demostrado sin reservas presenciales). Un estado parcial
  // es incierto y aborta el lote.
  const presencialSchema = async (conn) => {
    const db = await execute(conn, 'SELECT DATABASE() db', []);
    if (!Array.isArray(db) || db.length !== 1 || typeof db[0].db !== 'string' || !db[0].db) throw failure('NO_DISPONIBLE');
    const count = async (sql) => {
      const rows = await execute(conn, sql, []);
      if (!Array.isArray(rows) || rows.length !== 1) throw failure('INTEGRIDAD');
      const n = rows[0].total;
      if (!['0', '1', 0, 1].includes(n)) throw failure('INTEGRIDAD');
      return Number(n) === 1;
    };
    const table = await count("SELECT COUNT(*) total FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='reservas_venta_presencial_guardia' AND TABLE_TYPE='BASE TABLE'");
    const view = await count("SELECT COUNT(*) total FROM information_schema.VIEWS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='vista_guardia_venta_presencial'");
    if (table !== view) throw failure('NO_DISPONIBLE');
    return table;
  };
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
        // La limpieza es independiente del flag RF-09: una vez aplicada la
        // migración 008, los marcadores y triggers presenciales deben seguir
        // disponibles aunque el flag se apague.
        const schema = await presencialSchema(conn);
        const guard = await execute(conn, `SELECT nombre FROM vista_guardia_cobro WHERE nombre=?`, ['reservas_stock_guardia_cobro_bu']);
        if (!Array.isArray(guard) || guard.length !== 1 || guard[0].nombre !== 'reservas_stock_guardia_cobro_bu') throw failure('NO_DISPONIBLE');
        if (schema) {
          const presencialGuard = await execute(conn, 'SELECT nombre FROM vista_guardia_venta_presencial WHERE nombre=?', ['reservas_venta_presencial_guardia_bu']);
          if (!Array.isArray(presencialGuard) || presencialGuard.length !== 1 || presencialGuard[0].nombre !== 'reservas_venta_presencial_guardia_bu') throw failure('NO_DISPONIBLE');
        } else {
          // Compatibilidad RF-03: sin la vista ni la tabla de la migración 008,
          // la venta presencial falla cerrada al exigirlas y no puede crear
          // marcadores. Antes de liberar se demuestra que no existe ninguna
          // reserva presencial; si la hubiera, el esquema está inconsistente.
          const count = await execute(conn, "SELECT COUNT(*) total FROM reservas_stock WHERE motivo='venta_presencial'", []);
          if (!Array.isArray(count) || count.length !== 1 || !['0', 0].includes(count[0].total)) throw failure('INCIERTO');
        }
        // Excluir antes del LIMIT evita que una fila protegida monopolice lotes.
        // El filtro no sustituye la relectura actual bajo lock ni los triggers.
        const sql = schema
          ? "SELECT r.id FROM reservas_stock r WHERE r.estado='reservada' AND r.vence_en IS NOT NULL AND r.vence_en<=UTC_TIMESTAMP(6) AND NOT EXISTS (SELECT 1 FROM reservas_stock_guardia_cobro g WHERE g.reserva_id=r.id) AND NOT EXISTS (SELECT 1 FROM reservas_venta_presencial_guardia p WHERE p.reserva_id=r.id) ORDER BY r.vence_en,r.id LIMIT ? FOR UPDATE SKIP LOCKED"
          : "SELECT r.id FROM reservas_stock r WHERE r.estado='reservada' AND r.vence_en IS NOT NULL AND r.vence_en<=UTC_TIMESTAMP(6) AND NOT EXISTS (SELECT 1 FROM reservas_stock_guardia_cobro g WHERE g.reserva_id=r.id) ORDER BY r.vence_en,r.id LIMIT ? FOR UPDATE SKIP LOCKED";
        const rows = await execute(conn, sql, [limite]);
        if (!Array.isArray(rows)) throw failure('INTEGRIDAD');
        const ids = [];
        for (const row of rows) {
          if (!row || row.id == null) throw failure('INTEGRIDAD');
          const historica = await execute(conn, 'SELECT reserva_id FROM reservas_stock_guardia_cobro WHERE reserva_id=? FOR UPDATE', [row.id]);
          const presencial = schema ? await execute(conn, 'SELECT reserva_id FROM reservas_venta_presencial_guardia WHERE reserva_id=? FOR UPDATE', [row.id]) : [];
          if (!Array.isArray(historica) || historica.length > 1 || !Array.isArray(presencial) || presencial.length > 1) throw failure('INTEGRIDAD');
          if (!historica.length && !presencial.length) ids.push(row.id);
        }
        return ids;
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
