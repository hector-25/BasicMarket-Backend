'use strict';

const PRODUCT = `SELECT CAST(p.id AS CHAR) id,p.codigo,p.nombre,p.descripcion,
 CAST(p.categoria_id AS CHAR) categoriaId,c.nombre categoria,p.precio,p.imagen_url imagenUrl,
 p.activo,i.disponible stockDisponible,i.reservado stockReservado,p.stock_minimo stockMinimo
 FROM productos p JOIN categorias c ON c.id=p.categoria_id JOIN inventario i ON i.producto_id=p.id`;

function createRepository(pool) {
  const rows = async (sql, params = [], connection = pool) => (await connection.execute(sql, params))[0];
  const product = (row) => row && ({ ...row, activo: Boolean(row.activo), precio: String(row.precio) });
  const transaction = async (work) => {
    const connection = await pool.getConnection();
    let started = false;
    let committing = false;
    let reusable = true;
    try {
      await connection.beginTransaction();
      started = true;
      const result = await work(connection);
      committing = true;
      await connection.commit();
      committing = false;
      return result;
    } catch (error) {
      // Si COMMIT falló, su resultado puede ser desconocido; no reusar conexión.
      if (!started || committing) reusable = false;
      else {
        try { await connection.rollback(); } catch (_) { reusable = false; }
      }
      throw error;
    } finally {
      if (reusable) connection.release();
      else connection.destroy();
    }
  };
  const audit = (conn, actor, accion, entidad, id, before = null, after = null, motivo = null) => rows(
    'INSERT INTO auditoria (actor_id,accion,entidad,entidad_id,antes,despues,motivo) VALUES (?,?,?,?,?,?,?)',
    [actor.id, accion, entidad, String(id), before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), motivo], conn);
  const insertedId = async (conn) => (await rows('SELECT CAST(LAST_INSERT_ID() AS CHAR) id', [], conn))[0].id;
  const byId = async (id, conn = pool) => product((await rows(`${PRODUCT} WHERE p.id=?`, [id], conn))[0]);
  return {
    async products(filters) {
      const conditions = []; const params = [];
      if (!filters.inactive) conditions.push('p.activo=1');
      if (filters.q) { conditions.push('(p.nombre LIKE ? OR p.codigo LIKE ?)'); params.push(`%${filters.q}%`, `%${filters.q}%`); }
      if (filters.category) { conditions.push('p.categoria_id=?'); params.push(filters.category); }
      if (filters.low) conditions.push('i.disponible<=p.stock_minimo');
      return (await rows(`${PRODUCT}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} ORDER BY p.id`, params)).map(product);
    },
    product: byId,
    async categories() {
      return (await rows('SELECT CAST(id AS CHAR) id,nombre,activa FROM categorias ORDER BY nombre')).map((r) => ({ ...r, activa: Boolean(r.activa) }));
    },
    async createCategory(data, actor) {
      return transaction(async (conn) => {
        await rows('INSERT INTO categorias (nombre,activa) VALUES (?,1)', [data.nombre], conn);
        const id = await insertedId(conn);
        const value = { id, nombre: data.nombre, activa: true };
        await audit(conn, actor, 'crear', 'categoria', id, null, value);
        return value;
      });
    },
    async updateCategory(id, data, actor) {
      return transaction(async (conn) => {
        const found = await rows('SELECT CAST(id AS CHAR) id,nombre,activa FROM categorias WHERE id=? FOR UPDATE', [id], conn);
        if (!found.length) return null;
        await rows('UPDATE categorias SET nombre=?,activa=? WHERE id=?', [data.nombre, data.activa, id], conn);
        await audit(conn, actor, 'modificar', 'categoria', id, found[0], data);
        return { id, ...data };
      });
    },
    async createProduct(data, actor) {
      return transaction(async (conn) => {
        const category = await rows('SELECT id FROM categorias WHERE id=? AND activa=1 FOR UPDATE', [data.categoriaId], conn);
        if (!category.length) return null;
        await rows('INSERT INTO productos (codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo) VALUES (?,?,?,?,?,?,?,1)',
          [data.codigo, data.nombre, data.descripcion, data.categoriaId, data.precio, data.imagenUrl, data.stockMinimo], conn);
        const id = await insertedId(conn);
        await rows('INSERT INTO inventario (producto_id,disponible,reservado) VALUES (?,0,0)', [id], conn);
        const value = await byId(id, conn);
        await audit(conn, actor, 'crear', 'producto', id, null, value);
        return value;
      });
    },
    async updateProduct(id, data, actor) {
      return transaction(async (conn) => {
        const found = await rows('SELECT id FROM productos WHERE id=? FOR UPDATE', [id], conn);
        if (!found.length) return null;
        const before = await byId(id, conn);
        const category = await rows('SELECT id FROM categorias WHERE id=? AND activa=1 FOR UPDATE', [data.categoriaId], conn);
        if (!category.length) { const e = new Error('categoria'); e.code = 'INVALID_CATEGORY'; throw e; }
        await rows('UPDATE productos SET nombre=?,descripcion=?,categoria_id=?,precio=?,imagen_url=?,stock_minimo=? WHERE id=?',
          [data.nombre, data.descripcion, data.categoriaId, data.precio, data.imagenUrl, data.stockMinimo, id], conn);
        const after = await byId(id, conn);
        await audit(conn, actor, 'modificar', 'producto', id, before, after);
        return after;
      });
    },
    async deactivate(id, actor) {
      return transaction(async (conn) => {
        const found = await rows('SELECT id FROM productos WHERE id=? FOR UPDATE', [id], conn);
        if (!found.length) return null;
        const before = await byId(id, conn);
        await rows('UPDATE productos SET activo=0 WHERE id=?', [id], conn);
        const after = await byId(id, conn);
        await audit(conn, actor, 'desactivar', 'producto', id, before, after);
        return after;
      });
    },
    async inventory() { return (await rows(`${PRODUCT} ORDER BY p.id`)).map(product); },
    async movements(id) {
      if (!await byId(id)) return null;
      return rows('SELECT CAST(id AS CHAR) id,tipo,cantidad,motivo,CAST(actor_id AS CHAR) actorId,fecha FROM movimientos WHERE producto_id=? ORDER BY id DESC', [id]);
    },
    async move(id, data, actor) {
      return transaction(async (conn) => {
        const found = await rows('SELECT disponible FROM inventario WHERE producto_id=? FOR UPDATE', [id], conn);
        if (!found.length) return null;
        const before = Number(found[0].disponible);
        const after = data.tipo === 'ajuste' ? data.cantidad : before + (data.tipo === 'entrada' ? data.cantidad : -data.cantidad);
        if (after < 0 || after > 2147483647) { const e = new Error('stock'); e.code = 'STOCK'; throw e; }
        await rows('UPDATE inventario SET disponible=? WHERE producto_id=?', [after, id], conn);
        await rows('INSERT INTO movimientos (producto_id,tipo,cantidad,motivo,actor_id,anterior,posterior) VALUES (?,?,?,?,?,?,?)',
          [id, data.tipo, data.cantidad, data.motivo, actor.id, before, after], conn);
        await audit(conn, actor, 'movimiento', 'inventario', id, { disponible: before }, { disponible: after }, data.motivo);
        return byId(id, conn);
      });
    }
  };
}
module.exports = { createRepository };
