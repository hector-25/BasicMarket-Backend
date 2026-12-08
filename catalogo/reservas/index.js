'use strict';

// El adaptador es un puerto transaccional interno, no una frontera de autenticación.
// La frontera HTTP y su autenticación se componen por separado.
const { createHash } = require('node:crypto');

function error(code) { const e = new Error(code); e.code = code; return e; }
function text(value, max = 128) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value !== value.trim()) throw error('INVALIDO');
  return value;
}
function productId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/.test(value) || BigInt(value) > 18446744073709551615n) throw error('INVALIDO');
  return value;
}
function normalize(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.items) || !input.items.length || input.items.length > 100) throw error('INVALIDO');
  const id = text(input.id);
  if (Buffer.byteLength(id, 'utf8') > 128) throw error('INVALIDO');
  const actorId = productId(input.actorId);
  const motivo = text(input.motivo, 500);
  if (!['tarjeta', 'transferencia', 'efectivo'].includes(input.metodo)) throw error('INVALIDO');
  const ids = new Set();
  const conPrecio = input.items.some((item) => item && Object.hasOwn(item, 'precioCentavosEsperado'));
  const items = input.items.map((item) => {
    const productoId = productId(item && item.productoId);
    if (ids.has(productoId) || !Number.isSafeInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647) throw error('INVALIDO');
    ids.add(productoId);
    if (conPrecio && (typeof item.precioCentavosEsperado !== 'string' || !/^(0|[1-9]\d{0,11})$/.test(item.precioCentavosEsperado))) throw error('INVALIDO');
    return conPrecio ? { productoId, cantidad: item.cantidad, precioCentavosEsperado: item.precioCentavosEsperado } : { productoId, cantidad: item.cantidad };
  }).sort((a, b) => BigInt(a.productoId) < BigInt(b.productoId) ? -1 : 1);
  return { id, actorId, motivo, metodo: input.metodo, items };
}
function digest(data) { return createHash('sha256').update(JSON.stringify(data)).digest('hex'); }

function createReservas(store, { rechazoTerminalCandidato = false } = {}) {
  if (!store || typeof store.transaction !== 'function' || typeof store.get !== 'function') throw error('NO_DISPONIBLE');
  if (typeof rechazoTerminalCandidato !== 'boolean') throw error('NO_DISPONIBLE');
  async function crear(input) {
    const data = normalize(input);
    const hash = digest(data);
    const outcome = await store.transaction(async (tx) => {
      // claim serializa también la creación simultánea de una clave inexistente.
      const previous = await tx.claim(data.id, hash);
      if (previous) {
        if (previous.hash !== hash) throw error('CONFLICTO');
        // Un rechazo confirmado conserva la clave incluso al desactivar el
        // candidato. Nunca tratar un resultado malformado como terminal.
        if (previous.result && previous.result.tipo === 'rechazo_rf03_candidato') {
          if (!['STOCK_O_PRODUCTO', 'PRECIO'].includes(previous.result.codigo) || Object.keys(previous.result).length !== 2) throw error('INTEGRIDAD');
          return { rechazo: previous.result.codigo };
        }
        // La huella del claim es inmutable, pero el estado de la reserva no lo es.
        const current = await tx.lockReservation(data.id);
        if (!current || !['reservada', 'confirmada', 'liberada', 'consumida'].includes(current.estado) || !current.result || current.result.estado !== current.estado || current.result.id !== data.id) throw error('INTEGRIDAD');
        return { reserva: current.result };
      }
      const items = [];
      for (const item of data.items) {
        const row = await tx.lockProduct(item.productoId);
        let rechazo = null;
        if (!row || row.activo !== true || !Number.isSafeInteger(row.disponible) || !Number.isSafeInteger(row.reservado) || row.disponible < item.cantidad || row.reservado < 0 || row.reservado + item.cantidad > 2147483647 || typeof row.precio !== 'string' || !/^\d{1,10}\.\d{2}$/.test(row.precio)) rechazo = 'STOCK_O_PRODUCTO';
        else if (Object.hasOwn(item, 'precioCentavosEsperado') && BigInt(row.precio.replace('.', '')) !== BigInt(item.precioCentavosEsperado)) rechazo = 'PRECIO';
        if (rechazo) {
          if (!rechazoTerminalCandidato) throw error(rechazo);
          await tx.finishClaim(data.id, hash, { tipo: 'rechazo_rf03_candidato', codigo: rechazo });
          return { rechazo };
        }
        items.push({ ...item, precio: row.precio, disponible: row.disponible, reservado: row.reservado });
      }
      const minutes = { tarjeta: 15, transferencia: 1440, efectivo: 30 }[data.metodo];
      const result = await tx.createReservation(data, hash, minutes, items);
      if (!result) throw error('NO_DISPONIBLE');
      for (const item of items) await tx.changeInventory(data, item, 'reservar');
      await tx.finishClaim(data.id, hash, result);
      return { reserva: result };
    });
    // Solo informar un rechazo definitivo después de confirmar el claim. Un
    // commit incierto se propaga como tal y no autoriza liberar el marcador.
    if (outcome.rechazo) {
      const e = error(outcome.rechazo);
      e.rechazoTerminal = true;
      throw e;
    }
    return outcome.reserva;
  }
  async function cambiar(id, action, actorId, motivo) {
    text(id); if (Buffer.byteLength(id, 'utf8') > 128) throw error('INVALIDO'); productId(actorId); text(motivo, 500);
    return store.transaction(async (tx) => {
      const reservation = await tx.lockReservation(id);
      if (!reservation) throw error('NO_EXISTE');
      if (reservation.estado === ({ liberar: 'liberada', consumir: 'consumida', confirmar: 'confirmada' })[action]) return reservation.result;
      if (!['reservada', 'confirmada'].includes(reservation.estado)) throw error('TRANSICION');
      if (action === 'confirmar' && (reservation.metodo !== 'efectivo' || reservation.estado !== 'reservada')) throw error('TRANSICION');
      // El adaptador comprueba vencimiento usando reloj DB bajo el mismo lock.
      if (action !== 'liberar' && await tx.isExpired(reservation)) throw error('VENCIDA');
      if (action !== 'confirmar') {
        const items = [...reservation.items].sort((a, b) => BigInt(a.productoId) < BigInt(b.productoId) ? -1 : 1);
        for (const item of items) {
          const row = await tx.lockProduct(item.productoId);
          if (!row || !Number.isSafeInteger(row.reservado) || row.reservado < item.cantidad || !Number.isSafeInteger(row.disponible) || row.disponible < 0 || (action === 'liberar' && row.disponible + item.cantidad > 2147483647)) throw error('INTEGRIDAD');
          await tx.changeInventory({ id, actorId, motivo }, { ...item, ...row }, action);
        }
      }
      return tx.transition(reservation, action, { actorId, motivo });
    });
  }
  return Object.freeze({
    crear,
    consultar: async (id) => { text(id); if (Buffer.byteLength(id, 'utf8') > 128) throw error('INVALIDO'); return store.get(id); },
    confirmarEfectivo: (id, actorId, motivo) => cambiar(id, 'confirmar', actorId, motivo),
    liberar: (id, actorId, motivo) => cambiar(id, 'liberar', actorId, motivo),
    consumir: (id, actorId, motivo) => cambiar(id, 'consumir', actorId, motivo)
  });
}
module.exports = { createReservas };
