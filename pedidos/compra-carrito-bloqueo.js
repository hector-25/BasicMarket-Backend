'use strict';

// Primitivas internas candidatas: deben utilizarse dentro de una transacción
// compartida con la creación del pedido o la mutación. No conectadas a HTTP.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const idValido = (v) => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v) && BigInt(v) <= 18446744073709551615n;
const fail = (code) => { throw Object.assign(new Error('Operación no disponible'), { code }); };

async function bloquearCarrito(conn, clienteId) {
  if (!conn || typeof conn.execute !== 'function' || !idValido(clienteId)) fail('INVALIDO');
  const [carritos] = await conn.execute('SELECT cliente_id FROM carritos WHERE cliente_id=? FOR UPDATE', [clienteId]);
  if (!Array.isArray(carritos) || carritos.length !== 1) fail('CARRITO');
  const [rows] = await conn.execute('SELECT pedido_id pedidoId FROM rf03_compra_carrito_activa WHERE cliente_id=? FOR UPDATE', [clienteId]);
  if (!Array.isArray(rows) || rows.length > 1 || (rows.length && (typeof rows[0].pedidoId !== 'string' || !UUID.test(rows[0].pedidoId)))) fail('INVARIANTE');
  return rows.length ? rows[0].pedidoId : null;
}

async function exigirCarritoLibre(conn, clienteId) {
  if (await bloquearCarrito(conn, clienteId) !== null) fail('CONFLICTO');
}

async function adquirirCompra(conn, clienteId, pedidoId) {
  if (typeof pedidoId !== 'string' || !UUID.test(pedidoId)) fail('INVALIDO');
  const actual = await bloquearCarrito(conn, clienteId);
  if (actual === pedidoId) return { repetido: true };
  if (actual !== null) fail('CONFLICTO');
  const [result] = await conn.execute('INSERT INTO rf03_compra_carrito_activa (cliente_id,pedido_id) VALUES (?,?)', [clienteId, pedidoId]);
  if (!result || result.affectedRows !== 1) fail('INVARIANTE');
  return { repetido: false };
}

module.exports = { bloquearCarrito, exigirCarritoLibre, adquirirCompra };
