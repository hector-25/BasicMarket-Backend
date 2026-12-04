'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function fail(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }
function createGuardiaCobro({ pool } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  async function proteger(id) {
    if (typeof id !== 'string' || !UUID.test(id)) fail('INVALIDO');
    const conn = await pool.getConnection(); let phase = 'begin';
    try {
      await conn.beginTransaction(); phase = 'work';
      // La existencia del trigger se verifica en cada adquisición; no basta
      // un flag para autorizar cobros cuando falta el esquema de protección.
      const [triggers] = await conn.execute("SELECT nombre FROM vista_guardia_cobro WHERE nombre='reservas_stock_guardia_cobro_bu'", []);
      if (triggers.length !== 1) fail('NO_DISPONIBLE');
      const [rows] = await conn.execute('SELECT estado,metodo,vence_en FROM reservas_stock WHERE id=? FOR UPDATE', [id]);
      if (rows.length !== 1 || rows[0].estado !== 'confirmada' || rows[0].metodo !== 'efectivo' || rows[0].vence_en !== null) fail('RESERVA');
      const [existing] = await conn.execute('SELECT reserva_id FROM reservas_stock_guardia_cobro WHERE reserva_id=?', [id]);
      if (existing.length > 1) fail('INVARIANTE');
      if (!existing.length) await conn.execute('INSERT INTO reservas_stock_guardia_cobro (reserva_id) VALUES (?)', [id]);
      phase = 'commit'; await conn.commit(); phase = 'done';
      return { id, estado: 'confirmada', protegida: true };
    } catch (error) {
      if (phase === 'work') { try { await conn.rollback(); phase = 'rolledback'; } catch (_) {} }
      if (phase === 'commit') fail('INCIERTO');
      throw error;
    } finally { if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy(); }
  }
  // Únicamente para una revisión en curso. El marcador es irreversible para
  // la cuenta de aplicación: jamás usar al iniciar el plazo de 24 horas.
  async function protegerTransferencia(id, actorId) {
    if (typeof id !== 'string' || !UUID.test(id) || typeof actorId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(actorId) || BigInt(actorId) > 18446744073709551615n) fail('INVALIDO');
    const conn = await pool.getConnection(); let phase = 'begin';
    try {
      await conn.beginTransaction(); phase = 'work';
      const [triggers] = await conn.execute("SELECT nombre FROM vista_guardia_cobro WHERE nombre='reservas_stock_guardia_cobro_bu'", []);
      if (triggers.length !== 1) fail('NO_DISPONIBLE');
      const [rows] = await conn.execute('SELECT estado,metodo,CAST(actor_id AS CHAR) actorId FROM reservas_stock WHERE id=? FOR UPDATE', [id]);
      if (rows.length !== 1 || rows[0].estado !== 'reservada' || rows[0].metodo !== 'transferencia' || rows[0].actorId !== actorId) fail('RESERVA');
      // UTC_TIMESTAMP se fija al inicio de cada sentencia: consultar después
      // de obtener el lock para no aceptar un reloj anterior a una larga espera.
      const [expiry] = await conn.execute('SELECT CASE WHEN vence_en IS NOT NULL AND vence_en>UTC_TIMESTAMP(6) THEN 1 ELSE 0 END vigente FROM reservas_stock WHERE id=?', [id]);
      if (expiry.length !== 1 || Number(expiry[0].vigente) !== 1) fail('RESERVA');
      const [existing] = await conn.execute('SELECT reserva_id FROM reservas_stock_guardia_cobro WHERE reserva_id=?', [id]);
      if (existing.length > 1) fail('INVARIANTE');
      if (!existing.length) await conn.execute('INSERT INTO reservas_stock_guardia_cobro (reserva_id) VALUES (?)', [id]);
      phase = 'commit'; await conn.commit(); phase = 'done';
      return { id, estado: 'reservada', protegida: true };
    } catch (error) {
      if (phase === 'work') { try { await conn.rollback(); phase = 'rolledback'; } catch (_) {} }
      if (phase === 'commit') fail('INCIERTO');
      throw error;
    } finally { if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy(); }
  }
  return Object.freeze({ proteger, protegerTransferencia });
}
module.exports = { createGuardiaCobro };
