'use strict';

// Candidato aislado. No montar en HTTP sin implementar y verificar el puerto
// transaccional, la consulta HMAC a Pagos y la protección de rutas existentes.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[1-9][0-9]{0,19}$/;
function fail(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }
function valid(id, actorId) {
  if (typeof id !== 'string' || !UUID.test(id) || typeof actorId !== 'string' || !ID.test(actorId) || BigInt(actorId) > 18446744073709551615n) fail('INVALIDO');
}
function snapshot(row, id) {
  if (!row || row.id !== id || row.motivo !== 'venta_presencial' ||
      !['reservada', 'consumida'].includes(row.estado) || typeof row.protegida !== 'boolean') fail('INCIERTO');
  return row;
}

function createVentaPresencial({ store, pagos } = {}) {
  if (!store || typeof store.transaction !== 'function' || !pagos || typeof pagos.consultar !== 'function') throw new Error('Configuración inválida');

  async function proteger(id, actorId) {
    valid(id, actorId);
    return store.transaction(async (tx) => {
      const row = snapshot(await tx.lockReserva(id), id);
      if (row.actorId !== actorId) fail('DENEGADO');
      if (row.estado !== 'reservada') fail('TRANSICION');
      if (row.protegida) return { id, protegida: true };
      // El reloj de BD se consulta después de adquirir el bloqueo.
      if (await tx.vigente(id) !== true) fail('VENCIDA');
      await tx.insertarProteccion(id, actorId);
      return { id, protegida: true };
    });
  }

  async function consumir(id, actorId) {
    valid(id, actorId);
    // Pagos debe ser consultado por el adaptador HMAC, nunca por el llamador.
    let pago;
    try { pago = await pagos.consultar(id); } catch (_) { fail('INCIERTO'); }
    if (!pago || pago.clave !== id || pago.reservaId !== id || pago.estado !== 'pagado' || pago.irreversible !== true) fail('INCIERTO');
    return store.transaction(async (tx) => {
      const row = snapshot(await tx.lockReserva(id), id);
      if (row.actorId !== actorId) fail('DENEGADO');
      if (!row.protegida) fail('INCIERTO');
      if (row.estado === 'consumida') return row.resultado;
      // El adaptador debe consumir bajo el mismo lock, ordenando productos y
      // escribiendo inventario, historial y auditoría en esta transacción.
      const result = await tx.consumir(row, actorId);
      if (!result || result.id !== id || result.estado !== 'consumida') fail('INTEGRIDAD');
      return result;
    });
  }
  async function consultar(id) {
    if (typeof id !== 'string' || !UUID.test(id)) fail('INVALIDO');
    return store.transaction(async (tx) => {
      const row = await tx.lockReserva(id);
      if (!row) fail('NO_EXISTE');
      if (row.id !== id || row.motivo !== 'venta_presencial' ||
          !['reservada', 'consumida', 'liberada'].includes(row.estado) || typeof row.protegida !== 'boolean' ||
          (row.estado === 'liberada' && row.protegida)) fail('INTEGRIDAD');
      return { id, estado: row.estado, protegida: row.protegida };
    });
  }
  return Object.freeze({ proteger, consumir, consultar });
}

module.exports = { createVentaPresencial };
