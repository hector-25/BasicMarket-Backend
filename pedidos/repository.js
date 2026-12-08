'use strict';

const { exigirCarritoLibre } = require('./compra-carrito-bloqueo');

function createRepository(pool, { bloqueoCarrito = false } = {}) {
  if (typeof bloqueoCarrito !== 'boolean') throw new Error('Configuración inválida');
  const transaction = async (work) => {
    const conn = await pool.getConnection();
    let phase = 'begin';
    try {
      await conn.beginTransaction();
      phase = 'work';
      const result = await work(conn);
      phase = 'commit';
      await conn.commit();
      phase = 'done';
      return result;
    } catch (error) {
      if (phase === 'work') {
        try { await conn.rollback(); phase = 'rolledback'; } catch (_) { /* conexión incierta */ }
      }
      throw error;
    } finally {
      if (phase === 'done' || phase === 'rolledback') conn.release();
      else conn.destroy();
    }
  };
  return {
    async contarPedidos() {
      const [rows] = await pool.execute('SELECT CAST(COUNT(*) AS CHAR) total FROM pedidos', []);
      if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0].total !== 'string' ||
          !/^(0|[1-9][0-9]{0,15})$/.test(rows[0].total)) throw new Error('Conteo inválido');
      const total = Number(rows[0].total);
      if (!Number.isSafeInteger(total)) throw new Error('Conteo inválido');
      return total;
    },
    async list(owner) {
      const [rows] = await pool.execute('SELECT CAST(producto_id AS CHAR) productoId,cantidad FROM carrito_items WHERE cliente_id=? ORDER BY producto_id', [owner]);
      return rows;
    },
    async add(owner, productId, amount) {
      return transaction(async (conn) => {
        await conn.execute('INSERT INTO carritos (cliente_id) VALUES (?) ON DUPLICATE KEY UPDATE cliente_id=cliente_id', [owner]);
        if (bloqueoCarrito) await exigirCarritoLibre(conn, owner);
        await conn.execute('INSERT INTO carrito_items (cliente_id,producto_id,cantidad) VALUES (?,?,?)', [owner, productId, amount]);
      });
    },
    async update(owner, product, quantity) {
      if (!bloqueoCarrito) {
        const [result] = await pool.execute('UPDATE carrito_items SET cantidad=? WHERE cliente_id=? AND producto_id=?', [quantity, owner, product]);
        return result.affectedRows > 0;
      }
      return transaction(async (conn) => {
        await conn.execute('INSERT INTO carritos (cliente_id) VALUES (?) ON DUPLICATE KEY UPDATE cliente_id=cliente_id', [owner]);
        await exigirCarritoLibre(conn, owner);
        const [result] = await conn.execute('UPDATE carrito_items SET cantidad=? WHERE cliente_id=? AND producto_id=?', [quantity, owner, product]);
        return result.affectedRows > 0;
      });
    },
    async remove(owner, product) {
      if (!bloqueoCarrito) {
        const [result] = await pool.execute('DELETE FROM carrito_items WHERE cliente_id=? AND producto_id=?', [owner, product]);
        return result.affectedRows > 0;
      }
      return transaction(async (conn) => {
        await conn.execute('INSERT INTO carritos (cliente_id) VALUES (?) ON DUPLICATE KEY UPDATE cliente_id=cliente_id', [owner]);
        await exigirCarritoLibre(conn, owner);
        const [result] = await conn.execute('DELETE FROM carrito_items WHERE cliente_id=? AND producto_id=?', [owner, product]);
        return result.affectedRows > 0;
      });
    },
    async clear(owner) {
      if (!bloqueoCarrito) { await pool.execute('DELETE FROM carrito_items WHERE cliente_id=?', [owner]); return; }
      return transaction(async (conn) => {
        await conn.execute('INSERT INTO carritos (cliente_id) VALUES (?) ON DUPLICATE KEY UPDATE cliente_id=cliente_id', [owner]);
        await exigirCarritoLibre(conn, owner);
        await conn.execute('DELETE FROM carrito_items WHERE cliente_id=?', [owner]);
      });
    }
  };
}
module.exports = { createRepository };
