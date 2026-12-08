'use strict';

const { bloquearCarrito } = require('./compra-carrito-bloqueo');
const { reservaCoincide } = require('./reserva-carrito-verificacion');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[1-9][0-9]{0,19}$/;
const fail = (code) => { throw Object.assign(new Error('Operación no disponible'), { code }); };

// Solo para un llamador interno que haya consultado Catálogo autenticado. La
// evidencia recibida no es una prueba criptográfica y nunca debe venir de HTTP.
// No conecta este protocolo al servidor ni autoriza su activación.
async function limpiarCarritoConfirmado(pool, { clienteId, pedidoId, reserva } = {}) {
  if (!pool || typeof pool.getConnection !== 'function' || typeof clienteId !== 'string' ||
      !ID.test(clienteId) || BigInt(clienteId) > 18446744073709551615n ||
      typeof pedidoId !== 'string' || !UUID.test(pedidoId) || !reserva ||
      typeof reserva.id !== 'string' || !UUID.test(reserva.id) || reserva.estado !== 'confirmada') fail('INVALIDO');
  const conn = await pool.getConnection();
  let phase = 'begin';
  try {
    await conn.beginTransaction(); phase = 'work';
    // Orden: carrito -> marcador -> pedido -> intento -> limpieza -> detalles.
    // La cancelación ya bloquea pedido; si gana, se impide la limpieza.
    const activo = await bloquearCarrito(conn, clienteId);
    const [pedidos] = await conn.execute('SELECT CAST(cliente_id AS CHAR) clienteId,estado FROM pedidos WHERE id=? FOR UPDATE', [pedidoId]);
    if (!Array.isArray(pedidos) || pedidos.length !== 1 || pedidos[0].clienteId !== clienteId) fail('INVARIANTE');
    const [intentos] = await conn.execute('SELECT reserva_id reservaId,estado FROM intentos_reserva WHERE pedido_id=? FOR UPDATE', [pedidoId]);
    if (!Array.isArray(intentos) || intentos.length !== 1 || intentos[0].reservaId !== reserva.id) fail('INVARIANTE');
    const [marcas] = await conn.execute('SELECT CAST(cliente_id AS CHAR) clienteId,reserva_id reservaId FROM rf03_limpiezas_carrito WHERE pedido_id=? FOR UPDATE', [pedidoId]);
    if (!Array.isArray(marcas) || marcas.length > 1) fail('INVARIANTE');
    if (marcas.length) {
      if (marcas[0].clienteId !== clienteId || marcas[0].reservaId !== reserva.id || activo === pedidoId) fail('INVARIANTE');
      phase = 'commit'; await conn.commit(); phase = 'done';
      return { repetido: true };
    }
    if (activo !== pedidoId || pedidos[0].estado === 'cancelado' || intentos[0].estado !== 'confirmado') fail('CONFLICTO');
    const [items] = await conn.execute('SELECT CAST(producto_id AS CHAR) productoId,cantidad,CAST(precio_centavos AS CHAR) precioCentavos FROM pedido_items WHERE pedido_id=? ORDER BY producto_id FOR UPDATE', [pedidoId]);
    if (!reservaCoincide({ reserva: { reservaId: intentos[0].reservaId }, items }, reserva)) fail('RESERVA');
    const [carrito] = await conn.execute('SELECT CAST(producto_id AS CHAR) productoId,cantidad FROM carrito_items WHERE cliente_id=? ORDER BY producto_id FOR UPDATE', [clienteId]);
    if (!Array.isArray(carrito) || carrito.length !== items.length || carrito.some((item, i) =>
      item.productoId !== items[i].productoId || item.cantidad !== items[i].cantidad)) fail('CARRITO_CAMBIADO');
    const [deleted] = await conn.execute('DELETE FROM carrito_items WHERE cliente_id=?', [clienteId]);
    if (!deleted || deleted.affectedRows !== items.length) fail('INVARIANTE');
    const [inserted] = await conn.execute('INSERT INTO rf03_limpiezas_carrito (pedido_id,reserva_id,cliente_id,aplicada_en) VALUES (?,?,?,UTC_TIMESTAMP(6))', [pedidoId, reserva.id, clienteId]);
    if (!inserted || inserted.affectedRows !== 1) fail('INVARIANTE');
    const [removed] = await conn.execute('DELETE FROM rf03_compra_carrito_activa WHERE cliente_id=? AND pedido_id=?', [clienteId, pedidoId]);
    if (!removed || removed.affectedRows !== 1) fail('INVARIANTE');
    phase = 'commit'; await conn.commit(); phase = 'done';
    return { repetido: false };
  } catch (error) {
    if (phase === 'work') {
      try { await conn.rollback(); phase = 'rolledback'; } catch (_) { /* destruir conexión */ }
    }
    if (phase === 'commit') error.code = 'COMMIT_UNKNOWN';
    throw error;
  } finally {
    if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy();
  }
}

module.exports = { limpiarCarritoConfirmado };
