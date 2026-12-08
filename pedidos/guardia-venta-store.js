'use strict';

// Lectura primaria; la guardia también exige preflight y evidencia de Catálogo.
function createGuardiaVentaStore({ pool } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  return Object.freeze({ async obtenerGuardia(clave) {
    const c = await pool.getConnection();
    try {
      const [rows] = await c.execute(`SELECT v.clave,v.id ventaId,v.caja_id cajaId,CAST(v.cajero_id AS CHAR) cajeroId,
        v.clave reservaId,v.fase estado,CAST(v.total_centavos AS CHAR) importeCentavos,v.solicitud,
        v.estado ventaEstado,c.estado cajaEstado,CAST(c.cajero_id AS CHAR) cajaCajeroId,
        o.estado operacionEstado,o.tipo operacionTipo,CAST(o.actor_id AS CHAR) operacionActor
        FROM rf09_ventas v JOIN rf09_cajas c ON c.id=v.caja_id
        JOIN rf09_operaciones o ON o.clave=v.clave WHERE v.clave=?`, [clave]);
      if (!Array.isArray(rows) || rows.length !== 1) return null;
      const r = rows[0]; let solicitud;
      try { solicitud = typeof r.solicitud === 'string' ? JSON.parse(r.solicitud) : r.solicitud; } catch (_) { return null; }
      if (!solicitud || solicitud.cajaId !== r.cajaId || r.cajeroId !== r.cajaCajeroId || r.operacionActor !== r.cajeroId ||
          r.ventaEstado !== 'pendiente' || r.cajaEstado !== 'abierta' || r.operacionEstado !== 'pendiente' || r.operacionTipo !== 'venta') return null;
      return { clave: r.clave, ventaId: r.ventaId, cajaId: r.cajaId, cajeroId: r.cajeroId, reservaId: r.reservaId,
        estado: r.estado, importeCentavos: r.importeCentavos, efectivoRecibidoCentavos: solicitud.efectivoRecibidoCentavos, cajaProtegida: true };
    } finally { c.release(); }
  } });
}
module.exports = { createGuardiaVentaStore };
