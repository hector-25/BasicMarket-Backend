'use strict';

// Liberación de reservas de efectivo vencidas. No se ejecuta sola: el operador
// debe habilitarla tras aplicar la migración de sistema y revisar la auditoría.
// El actor es explícitamente de sistema; nunca se reutiliza un ID humano.
function createLimpieza({ store, actorSistema = 'sistema_vencimientos' } = {}) {
  if (!store || typeof store.transaction !== 'function' ||
      typeof actorSistema !== 'string' || !/^sistema_[a-z0-9_]{2,31}$/.test(actorSistema)) {
    throw new Error('Configuración de limpieza inválida');
  }
  const order = (a, b) => BigInt(a.productoId) < BigInt(b.productoId) ? -1 : 1;

  async function liberarVencidas({ limite = 50 } = {}) {
    if (!Number.isInteger(limite) || limite < 1 || limite > 200) throw new Error('Límite inválido');
    return store.transaction(async (tx) => {
      // El puerto excluye marcadores antes del límite y los relee bajo el lock
      // de cada reserva; un esquema o una lectura inciertos abortan el lote.
      const ids = await tx.lockExpired(limite);
      let liberadas = 0;
      for (const id of ids) {
        // El lock de la fila se toma de nuevo; otra transacción pudo resolverla.
        const reservation = await tx.lockReservation(id);
        if (!reservation || reservation.estado !== 'reservada') continue;
        if (!await tx.isExpired(reservation)) continue;
        const items = [...reservation.items].sort(order);
        for (const item of items) {
          const row = await tx.lockProduct(item.productoId);
          if (!row || !Number.isSafeInteger(row.reservado) || row.reservado < item.cantidad ||
              !Number.isSafeInteger(row.disponible) || row.disponible < 0) throw Object.assign(new Error('Integridad'), { code: 'INTEGRIDAD' });
          await tx.changeInventorySistema({ id, actorSistema, motivo: 'vencimiento' }, { ...item, ...row }, 'liberar');
        }
        await tx.transitionSistema(reservation, 'liberar', { actorSistema, motivo: 'vencimiento' });
        liberadas += 1;
      }
      return liberadas;
    });
  }
  return Object.freeze({ liberarVencidas });
}

module.exports = { createLimpieza };
