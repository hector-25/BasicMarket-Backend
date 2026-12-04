'use strict';

// Puerto de lectura agregado: no devuelve datos de intentos individuales.
function createResumenPagos({ pool } = {}) {
  if (!pool || typeof pool.execute !== 'function') throw new Error('Configuración inválida');
  async function contarConfirmados() {
    const [rows] = await pool.execute("SELECT CAST(COUNT(*) AS CHAR) AS total FROM intento_pago WHERE estado = 'pagado'");
    if (!Array.isArray(rows) || rows.length !== 1 || typeof rows[0].total !== 'string' || !/^(0|[1-9][0-9]*)$/.test(rows[0].total)) throw new Error('Resumen inválido');
    const total = Number(rows[0].total);
    if (!Number.isSafeInteger(total)) throw new Error('Resumen inválido');
    return total;
  }
  return Object.freeze({ contarConfirmados });
}

module.exports = { createResumenPagos };
