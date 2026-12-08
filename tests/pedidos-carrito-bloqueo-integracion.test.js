'use strict';

const { createRepository } = require('../pedidos/repository');
const { adquirirCompra } = require('../pedidos/compra-carrito-bloqueo');

const pedido = '11111111-1111-4111-8111-111111111111';

// Simula dos conexiones con lock exclusivo hasta commit; no sustituye MySQL.
function poolSimulado({ esquema = true } = {}) {
  let cola = Promise.resolve(); let marcador = null; const escrituras = [];
  return {
    escrituras,
    async getConnection() {
      let liberar = null; let pendiente = null;
      async function lock() {
        if (liberar) return;
        const anterior = cola;
        cola = new Promise((resolve) => { liberar = resolve; });
        await anterior;
      }
      return {
        async beginTransaction() {},
        async execute(sql, args) {
          if (sql.startsWith('INSERT INTO carritos') || sql.startsWith('SELECT cliente_id FROM carritos')) {
            await lock();
            return sql.startsWith('SELECT') ? [[{ cliente_id: args[0] }]] : [{ affectedRows: 1 }];
          }
          if (sql.startsWith('SELECT pedido_id pedidoId')) {
            if (!esquema) throw Object.assign(new Error('tabla ausente'), { code: 'ER_NO_SUCH_TABLE' });
            return [marcador ? [{ pedidoId: marcador }] : []];
          }
          if (sql.startsWith('INSERT INTO rf03_compra_carrito_activa')) { pendiente = args[1]; return [{ affectedRows: 1 }]; }
          escrituras.push(sql); return [{ affectedRows: 1 }];
        },
        async commit() { if (pendiente) marcador = pendiente; if (liberar) liberar(); },
        async rollback() { if (liberar) liberar(); }, release() {}, destroy() {}
      };
    }
  };
}

test.each([
  ['POST', (r) => r.add('1', '2', 1)],
  ['PUT', (r) => r.update('1', '2', 2)],
  ['DELETE producto', (r) => r.remove('1', '2')],
  ['DELETE carrito', (r) => r.clear('1')]
])('%s de otra sesión espera la compra y rechaza sin escribir', async (_nombre, mutar) => {
  const pool = poolSimulado(); const compra = await pool.getConnection();
  await compra.beginTransaction();
  await adquirirCompra(compra, '1', pedido);
  const intento = mutar(createRepository(pool, { bloqueoCarrito: true }));
  let terminado = false; intento.catch(() => {}).finally(() => { terminado = true; });
  await new Promise((resolve) => setImmediate(resolve));
  expect(terminado).toBe(false);
  await compra.commit();
  await expect(intento).rejects.toMatchObject({ code: 'CONFLICTO' });
  expect(pool.escrituras).toEqual([]);
});

test('dos compras distintas serializan y solo una adquiere el carrito', async () => {
  const pool = poolSimulado();
  const primera = await pool.getConnection(); const segunda = await pool.getConnection();
  await primera.beginTransaction(); await segunda.beginTransaction();
  await adquirirCompra(primera, '1', pedido);
  const intento = adquirirCompra(segunda, '1', '22222222-2222-4222-8222-222222222222');
  await primera.commit();
  await expect(intento).rejects.toMatchObject({ code: 'CONFLICTO' });
  await segunda.rollback();
});

test.each([
  (r) => r.add('1', '2', 1), (r) => r.update('1', '2', 2),
  (r) => r.remove('1', '2'), (r) => r.clear('1')
])('mutación falla cerrada si falta la migración', async (mutar) => {
  const pool = poolSimulado({ esquema: false });
  await expect(mutar(createRepository(pool, { bloqueoCarrito: true }))).rejects.toMatchObject({ code: 'ER_NO_SUCH_TABLE' });
  expect(pool.escrituras).toEqual([]);
});
