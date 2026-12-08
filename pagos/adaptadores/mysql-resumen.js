'use strict';

// Puerto de lectura agregado: no devuelve datos de intentos individuales.
// El histórico presencial se cuenta siempre, aunque las nuevas ventas estén
// deshabilitadas. Si la migración 005 no está aplicada se conserva el conteo
// RF-05, pero solo tras demostrar que no puede existir histórico presencial.
function createResumenPagos({ pool } = {}) {
  if (!pool || typeof pool.execute !== 'function') throw new Error('Configuración inválida');
  const combined = "SELECT CAST((SELECT COUNT(*) FROM intento_pago WHERE estado = 'pagado') + (SELECT COUNT(*) FROM pago_presencial WHERE estado = 'pagado') AS CHAR) AS total";
  const rf05 = "SELECT CAST(COUNT(*) AS CHAR) AS total FROM intento_pago WHERE estado = 'pagado'";
  const audit = "SELECT CAST(COUNT(*) AS CHAR) AS total FROM auditoria_pago_presencial";
  const parse = (rows) => {
    if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0].total !== 'string' || !/^(0|[1-9][0-9]*)$/.test(rows[0].total)) throw new Error('Resumen inválido');
    const total = Number(rows[0].total);
    if (!Number.isSafeInteger(total)) throw new Error('Resumen inválido');
    return total;
  };
  async function contarConfirmados() {
    try {
      const [rows] = await pool.execute(combined);
      return parse(rows);
    } catch (e) {
      if (e.code !== 'ER_NO_SUCH_TABLE' || !String(e.message).includes('pago_presencial')) throw e;
      // La auditoría presencial se inserta en la misma transacción que cada
      // pago. Si existe y tiene filas, la tabla principal faltante implica un
      // histórico incompleto y no se devuelve una cifra parcial.
      let auditRows = null;
      try { [auditRows] = await pool.execute(audit); }
      catch (auditError) { if (auditError.code !== 'ER_NO_SUCH_TABLE') throw auditError; }
      if (auditRows !== null && parse(auditRows) !== 0) throw new Error('Resumen presencial incompleto');
      const [rows] = await pool.execute(rf05);
      return parse(rows);
    }
  }
  return Object.freeze({ contarConfirmados });
}

module.exports = { createResumenPagos };
