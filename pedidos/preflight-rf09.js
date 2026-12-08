'use strict';

// Detecta ausencia de esquema y guardias, no verifica la definición del SQL.
// El DBA debe revisar manualmente las migraciones, permisos y triggers.
function createPreflightRf09({ pool } = {}) {
  if (!pool || typeof pool.execute !== 'function') throw new Error('Configuración inválida');
  return async () => {
    try {
      const [guards] = await pool.execute('SELECT nombre FROM rf09_guardia_ventas', []);
      if (!Array.isArray(guards) || guards.length !== 2 || !['rf09_venta_bi', 'rf09_venta_bu'].every((name) => guards.some((row) => row.nombre === name))) return false;
      const [indexes] = await pool.execute("SELECT NON_UNIQUE nonUnique,COLUMN_NAME columnName FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='rf09_cajas' AND INDEX_NAME='uq_rf09_caja_abierta'", []);
      if (!Array.isArray(indexes) || indexes.length !== 1 || Number(indexes[0].nonUnique) !== 0 || indexes[0].columnName !== 'cajero_abierto') return false;
      await pool.execute('SELECT id,clave,caja_id,cajero_id,estado,fase,total_centavos,solicitud,cotizacion,evidencia_reserva,evidencia_pago,resultado FROM rf09_ventas LIMIT 0', []);
      await pool.execute('SELECT clave,actor_id,tipo,solicitud_hash,estado,resultado FROM rf09_operaciones LIMIT 0', []);
      await pool.execute('SELECT venta_id,actor_id,accion,motivo,ocurrido_en FROM rf09_auditoria_venta LIMIT 0', []);
      return true;
    } catch (_) { return false; }
  };
}
module.exports = { createPreflightRf09 };
