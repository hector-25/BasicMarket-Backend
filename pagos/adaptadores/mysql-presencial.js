'use strict';

const { randomUUID } = require('node:crypto');
function error(code) { return Object.assign(new Error('Operación no disponible'), { code }); }
function createPresencialStore({ pool } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw error('CONFIGURACION');
  const select = 'SELECT id, clave, venta_id ventaId, caja_id cajaId, CAST(cajero_id AS CHAR) cajeroId, reserva_id reservaId, CAST(importe_centavos AS CHAR) importeCentavos, estado FROM pago_presencial WHERE clave = ?';
  async function consultar(clave) {
    const conn = await pool.getConnection();
    try { const [rows] = await conn.execute(select, [clave]); return rows[0] || null; } finally { conn.release(); }
  }
  async function registrar(v) {
    const conn = await pool.getConnection(); let fase = 'inicio';
    try {
      // En READ COMMITTED la primera lectura tras una colisión ve la fila
      // confirmada que hizo fallar el INSERT, sin adquirir bloqueo de lectura.
      // La cuenta debe carecer de UPDATE y DELETE sobre estas tablas.
      await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await conn.beginTransaction(); fase = 'trabajo';
      let insertado = true;
      try {
        await conn.execute('INSERT INTO pago_presencial (id,clave,venta_id,caja_id,cajero_id,reserva_id,importe_centavos,estado) VALUES (?,?,?,?,?,?,?,?)',
          [randomUUID(), v.clave, v.ventaId, v.cajaId, v.cajeroId, v.reservaId, v.importeCentavos, 'pagado']);
      } catch (e) {
        if (e.code !== 'ER_DUP_ENTRY') throw e;
        insertado = false;
      }
      if (insertado) {
        await conn.execute('INSERT INTO auditoria_pago_presencial (clave,actor_id,accion,motivo) VALUES (?,?,?,?)',
          [v.clave, v.cajeroId, 'confirmar_efectivo', 'efectivo_venta_presencial']);
      }
      const [rows] = await conn.execute(select, [v.clave]);
      const row = rows[0];
      if (!row || ['ventaId', 'cajaId', 'cajeroId', 'reservaId', 'importeCentavos'].some((k) => row[k] !== v[k])) throw error('CONFLICTO');
      if (row.estado !== 'pagado') throw error('INCIERTO');
      fase = 'commit'; await conn.commit(); fase = 'listo'; return row;
    } catch (e) {
      if (fase === 'commit') throw error('COMMIT_INCIERTO');
      if (fase === 'trabajo') { try { await conn.rollback(); fase = 'revertido'; } catch (_) {} }
      throw e;
    } finally { if (fase === 'listo' || fase === 'revertido') conn.release(); else conn.destroy(); }
  }
  return Object.freeze({ registrar, consultar });
}
module.exports = { createPresencialStore };
