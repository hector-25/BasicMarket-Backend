'use strict';

const { randomUUID } = require('crypto');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function failure(code) { const error = new Error('Operación no disponible'); error.code = code; return error; }
const validId = (v) => typeof v === 'string' && uuid.test(v);
const validActor = (v) => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v) && BigInt(v) <= 18446744073709551615n;
const validReason = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 255;

// Adaptador aislado: no verifica pedidos, reservas ni caja y no registra cobros.
function createIntentStore({ pool, newId = randomUUID } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw failure('CONFIGURACION');

  async function preparar(input) {
    if (!input || ![input.clave, input.pedidoId].every(validId) || !validActor(input.actorId) ||
        !['efectivo', 'transferencia', 'tarjeta'].includes(input.metodo) ||
        !Number.isSafeInteger(input.importeCentavos) || input.importeCentavos <= 0 ||
        !validReason(input.motivo)) throw failure('INVALIDO');
    const id = newId();
    if (typeof id !== 'string' || !uuid.test(id)) throw failure('CONFIGURACION');
    const conn = await pool.getConnection();
    let started = false;
    let commitAttempted = false;
    let discard = false;
    try {
      try { await conn.beginTransaction(); started = true; } catch (error) { discard = true; throw error; }
      try {
        await conn.execute('INSERT INTO intento_pago (id, clave_idempotencia, pedido_id, actor_id, metodo, importe_centavos, estado) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [id, input.clave, input.pedidoId, input.actorId, input.metodo, input.importeCentavos, 'preparado']);
      } catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        const [rows] = await conn.execute('SELECT id, pedido_id, CAST(actor_id AS CHAR) AS actor_id, metodo, importe_centavos, estado FROM intento_pago WHERE clave_idempotencia = ? FOR UPDATE', [input.clave]);
        const row = rows[0];
        if (!row || row.pedido_id !== input.pedidoId || row.actor_id !== input.actorId || row.metodo !== input.metodo ||
            String(row.importe_centavos) !== String(input.importeCentavos)) throw failure('CONFLICTO');
        try { await conn.rollback(); started = false; } catch (rollbackError) { discard = true; started = false; throw rollbackError; }
        return { id: row.id, estado: row.estado, repetido: true };
      }
      await conn.execute('INSERT INTO auditoria_pago (intento_id, actor_id, accion, motivo) VALUES (?, ?, ?, ?)',
        [id, input.actorId, 'preparar', input.motivo.trim()]);
      commitAttempted = true;
      await conn.commit(); started = false;
      return { id, estado: 'preparado', repetido: false };
    } catch (error) {
      if (commitAttempted) { discard = true; throw failure('COMMIT_INCIERTO'); }
      if (started) { try { await conn.rollback(); } catch (_) { discard = true; } }
      throw error;
    } finally {
      if (discard) conn.destroy(); else conn.release();
    }
  }
  // Abandono puramente local: no representa cancelación del pedido ni reembolso.
  // El llamador confiable debe verificar identidad y permisos antes de invocar.
  async function abandonar(input) {
    if (!input || !validId(input.id) || !validActor(input.actorId) || !validReason(input.motivo)) throw failure('INVALIDO');
    const conn = await pool.getConnection();
    let started = false;
    let commitAttempted = false;
    let discard = false;
    try {
      try { await conn.beginTransaction(); started = true; } catch (error) { discard = true; throw error; }
      const [rows] = await conn.execute('SELECT id, CAST(actor_id AS CHAR) AS actor_id, estado FROM intento_pago WHERE id = ? FOR UPDATE', [input.id]);
      const row = rows[0];
      if (!row) throw failure('NO_EXISTE');
      if (row.actor_id !== input.actorId) throw failure('DENEGADO');
      if (row.estado === 'abandonado') {
        try { await conn.rollback(); started = false; } catch (error) { discard = true; started = false; throw error; }
        return { id: row.id, estado: row.estado, repetido: true };
      }
      if (row.estado !== 'preparado') throw failure('TRANSICION');
      const [result] = await conn.execute('UPDATE intento_pago SET estado = ? WHERE id = ? AND estado = ?', ['abandonado', input.id, 'preparado']);
      if (result.affectedRows !== 1) throw failure('CONFLICTO');
      await conn.execute('INSERT INTO auditoria_pago (intento_id, actor_id, accion, motivo) VALUES (?, ?, ?, ?)',
        [input.id, input.actorId, 'abandonar', input.motivo.trim()]);
      commitAttempted = true;
      await conn.commit(); started = false;
      return { id: row.id, estado: 'abandonado', repetido: false };
    } catch (error) {
      if (commitAttempted) { discard = true; throw failure('COMMIT_INCIERTO'); }
      if (started) { try { await conn.rollback(); } catch (_) { discard = true; } }
      throw error;
    } finally {
      if (discard) conn.destroy(); else conn.release();
    }
  }
  // Solo el orquestador confiable puede llamar confirmar después de obtener
  // la barrera de Pedidos y la guardia durable de Catálogo.
  async function confirmar(input) {
    if (!input || !validId(input.id) || !validActor(input.actorId) || !validReason(input.motivo)) throw failure('INVALIDO');
    const conn = await pool.getConnection(); let phase = 'begin';
    try {
      await conn.beginTransaction(); phase = 'work';
      const [rows] = await conn.execute('SELECT id, CAST(actor_id AS CHAR) AS actor_id, metodo, estado FROM intento_pago WHERE id = ? FOR UPDATE', [input.id]);
      if (rows.length !== 1) throw failure('NO_EXISTE');
      const row = rows[0];
      if (row.actor_id !== input.actorId) throw failure('DENEGADO');
      if (row.metodo !== 'efectivo' || !['preparado', 'pagado'].includes(row.estado)) throw failure('TRANSICION');
      if (row.estado === 'preparado') {
        const [updated] = await conn.execute("UPDATE intento_pago SET estado = 'pagado' WHERE id = ? AND estado = 'preparado'", [input.id]);
        if (updated.affectedRows !== 1) throw failure('CONFLICTO');
        await conn.execute('INSERT INTO auditoria_pago (intento_id, actor_id, accion, motivo) VALUES (?, ?, ?, ?)',
          [input.id, input.actorId, 'confirmar_efectivo', input.motivo.trim()]);
      }
      phase = 'commit'; await conn.commit(); phase = 'done';
      return { id: input.id, estado: 'pagado' };
    } catch (error) {
      if (phase === 'work') { try { await conn.rollback(); phase = 'rolledback'; } catch (_) {} }
      if (phase === 'commit') throw failure('COMMIT_INCIERTO');
      throw error;
    } finally { if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy(); }
  }
  async function porPedido(pedidoId) {
    if (!validId(pedidoId)) throw failure('INVALIDO');
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.execute("SELECT id,pedido_id pedidoId,clave_idempotencia clave,CAST(actor_id AS CHAR) actorId,metodo,estado,CAST(importe_centavos AS CHAR) importeCentavos FROM intento_pago WHERE pedido_exclusivo = ?", [pedidoId]);
      if (rows.length > 1) throw failure('INVARIANTE');
      if (!rows.length) return null;
      const row = rows[0];
      const amount = Number(row.importeCentavos);
      if (!Number.isSafeInteger(amount) || amount <= 0 || String(amount) !== String(row.importeCentavos)) throw failure('INVARIANTE');
      return { ...row, importeCentavos: amount };
    } finally { conn.release(); }
  }
  return Object.freeze({ preparar, abandonar, confirmar, porPedido });
}

module.exports = { createIntentStore };
