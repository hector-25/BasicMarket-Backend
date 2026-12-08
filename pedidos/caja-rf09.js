'use strict';

const crypto = require('crypto');
const { idValid } = require('../catalogo/app');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX = 18446744073709551615n;
const fail = (code) => { const e = new Error('Operación no disponible'); e.code = code; throw e; };
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const amount = (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= MAX;
const validUuid = (v) => typeof v === 'string' && UUID.test(v);
const actorRole = (actor, roles) => { if (!actor || !idValid(actor.id) || !roles.includes(actor.rol)) fail('DENEGADO'); };
const parse = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { fail('INVARIANTE'); } };
const columns = `id,CAST(cajero_id AS CHAR) cajeroId,estado,CAST(saldo_inicial AS CHAR) saldoInicialCentavos,DATE_FORMAT(abierta_en,'%Y-%m-%dT%H:%i:%s.%fZ') abiertaEn`;

function createCajaRf09({ pool, uuid = crypto.randomUUID } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  async function tx(work) {
    const c = await pool.getConnection(); let phase = 'begin';
    try {
      await c.beginTransaction(); phase = 'work';
      // Comprobar la migración completa y la barrera de unicidad antes de operar.
      const [indexes] = await c.execute("SELECT NON_UNIQUE nonUnique,COLUMN_NAME columnName FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='rf09_cajas' AND INDEX_NAME='uq_rf09_caja_abierta'", []);
      if (!Array.isArray(indexes) || indexes.length !== 1 || Number(indexes[0].nonUnique) !== 0 || indexes[0].columnName !== 'cajero_abierto') fail('INVARIANTE');
      const [guards] = await c.execute('SELECT nombre FROM rf09_guardia_ventas', []);
      if (!Array.isArray(guards) || guards.length !== 2 || !['rf09_venta_bi', 'rf09_venta_bu'].every((name) => guards.some((guard) => guard.nombre === name))) fail('INVARIANTE');
      await c.execute('SELECT id,cajero_id,estado,cajero_abierto,saldo_inicial,abierta_en,cerrada_en FROM rf09_cajas LIMIT 0', []);
      await c.execute('SELECT clave,actor_id,tipo,solicitud_hash,estado,resultado,creado_en FROM rf09_operaciones LIMIT 0', []);
      await c.execute('SELECT id,caja_id,estado,total_centavos,resultado,creada_en FROM rf09_ventas LIMIT 0', []);
      await c.execute('SELECT id,caja_id,actor_id,accion,motivo,ocurrido_en FROM rf09_auditoria_caja LIMIT 0', []);
      const result = await work(c); phase = 'commit'; await c.commit(); phase = 'done'; return result;
    } catch (error) { 
      console.error('[RF09 CAJA]', {
        fase: phase,
        codigo: error.code,
        errno: error.errno,
        sqlState: error.sqlState
      });
      if (phase === 'work') { try { await c.rollback(); phase = 'rolledback'; } catch (_) {} }
      if (phase === 'commit') error.code = 'INCIERTO';
      throw error;
    } finally { if (phase === 'done' || phase === 'rolledback') c.release(); else c.destroy(); }
  }
  async function query(c, sql, params = []) { const [rows] = await c.execute(sql, params); return rows; }
  async function lockOperation(c, actor, type, clave, data) {
    const hash = crypto.createHash('sha256').update(JSON.stringify([type, actor.id, data])).digest();
    let created = false;
    try {
      await query(c, `INSERT INTO rf09_operaciones (clave,actor_id,tipo,solicitud_hash,estado,creado_en) VALUES (?,?,?,?,'pendiente',UTC_TIMESTAMP(6))`, [clave, actor.id, type, hash]);
      created = true;
    } catch (error) { if (!error || error.code !== 'ER_DUP_ENTRY') throw error; }
    const rows = await query(c, 'SELECT CAST(actor_id AS CHAR) actorId,tipo,solicitud_hash hash,estado,resultado FROM rf09_operaciones WHERE clave=? FOR UPDATE', [clave]);
    if (rows.length !== 1) fail('INVARIANTE');
    const row = rows[0];
    if (row.actorId !== actor.id || row.tipo !== type || !Buffer.isBuffer(row.hash) || !row.hash.equals(hash)) fail('CONFLICTO');
    if (row.estado === 'completado') { const result = parse(row.resultado); if (!result || typeof result !== 'object') fail('INVARIANTE'); return result; }
    if (!created || row.estado !== 'pendiente' || row.resultado !== null) fail('INCIERTO');
    return null;
  }
  async function finish(c, clave, result) {
    const r = await query(c, `UPDATE rf09_operaciones SET estado='completado',resultado=? WHERE clave=? AND estado='pendiente'`, [JSON.stringify(result), clave]);
    if (r.affectedRows !== 1) fail('INVARIANTE');
  }
  async function cajaLock(c, id, actor) {
    const rows = await query(c, `SELECT ${columns} FROM rf09_cajas WHERE id=? FOR UPDATE`, [id]);
    if (!rows.length) fail('NO_EXISTE');
    if (rows.length !== 1) fail('INVARIANTE');
    if (actor.rol === 'cajero' && rows[0].cajeroId !== actor.id) fail('DENEGADO');
    return rows[0];
  }
  return Object.freeze({
    async abrir(actor, input) {
      actorRole(actor, ['cajero']);
      if (!exact(input, ['clave', 'saldoInicialCentavos']) || !validUuid(input.clave) || !amount(input.saldoInicialCentavos)) fail('INVALIDO');
      return tx(async (c) => {
        const previous = await lockOperation(c, actor, 'apertura', input.clave, input.saldoInicialCentavos);
        if (previous) return previous;
        const id = uuid(); if (!validUuid(id)) fail('INVARIANTE');
        await query(c, `INSERT INTO rf09_cajas (id,cajero_id,estado,saldo_inicial,abierta_en) VALUES (?,?,'abierta',?,UTC_TIMESTAMP(6))`, [id, actor.id, input.saldoInicialCentavos]);
        const rows = await query(c, `SELECT ${columns} FROM rf09_cajas WHERE id=?`, [id]);
        if (rows.length !== 1) fail('INVARIANTE');
        const result = { caja: rows[0] };
        await query(c, `INSERT INTO rf09_auditoria_caja (caja_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,'apertura','apertura de caja',UTC_TIMESTAMP(6))`, [id, actor.id]);
        await finish(c, input.clave, result); return result;
      });
    },
    async actual(actor) {
      actorRole(actor, ['cajero']);
      return tx(async (c) => { const rows = await query(c, `SELECT ${columns} FROM rf09_cajas WHERE cajero_id=? AND estado='abierta'`, [actor.id]); if (rows.length > 1) fail('INVARIANTE'); return { caja: rows[0] || null }; });
    },
    async listar(actor) {
      actorRole(actor, ['administrador']);
      return tx(async (c) => ({ items: await query(c, `SELECT ${columns} FROM rf09_cajas ORDER BY abierta_en DESC,id DESC`) }));
    },
    async ventas(actor, id) {
      actorRole(actor, ['cajero', 'administrador']); if (!validUuid(id)) fail('INVALIDO');
      return tx(async (c) => {
        await cajaLock(c, id, actor);
        const rows = await query(c, `SELECT resultado FROM rf09_ventas WHERE caja_id=? AND estado='completada' ORDER BY creada_en DESC,id DESC`, [id]);
        return { items: rows.map((row) => { const result = parse(row.resultado); if (!result || result.estado !== 'completada' || result.cajaId !== id) fail('INVARIANTE'); return result; }) };
      });
    },
    async cerrar(actor, id, input) {
      actorRole(actor, ['cajero']);
      if (!validUuid(id) || !exact(input, ['clave', 'efectivoContadoCentavos']) || !validUuid(input.clave) || !amount(input.efectivoContadoCentavos)) fail('INVALIDO');
      return tx(async (c) => {
        const previous = await lockOperation(c, actor, 'cierre', input.clave, [id, input.efectivoContadoCentavos]);
        if (previous) return previous;
        const caja = await cajaLock(c, id, actor); if (caja.estado !== 'abierta') fail('CONFLICTO');
        const rows = await query(c, `SELECT estado,CAST(total_centavos AS CHAR) total FROM rf09_ventas WHERE caja_id=? FOR UPDATE`, [id]);
        let ingresos = 0n;
        for (const row of rows) { if (row.estado !== 'completada') fail('CONFLICTO'); if (!amount(row.total)) fail('INVARIANTE'); ingresos += BigInt(row.total); }
        if (!amount(caja.saldoInicialCentavos) || ingresos > MAX || ingresos + BigInt(caja.saldoInicialCentavos) > MAX) fail('INVARIANTE');
        const esperado = ingresos + BigInt(caja.saldoInicialCentavos);
        const update = await query(c, `UPDATE rf09_cajas SET estado='cerrada',cerrada_en=UTC_TIMESTAMP(6) WHERE id=? AND estado='abierta'`, [id]);
        if (update.affectedRows !== 1) fail('INVARIANTE');
        const dates = await query(c, `SELECT DATE_FORMAT(cerrada_en,'%Y-%m-%dT%H:%i:%s.%fZ') cerradaEn FROM rf09_cajas WHERE id=?`, [id]);
        if (dates.length !== 1 || !dates[0].cerradaEn) fail('INVARIANTE');
        const result = { caja: { id, estado: 'cerrada', saldoInicialCentavos: caja.saldoInicialCentavos, ingresosCentavos: ingresos.toString(), efectivoEsperadoCentavos: esperado.toString(), efectivoContadoCentavos: input.efectivoContadoCentavos, diferenciaCentavos: (BigInt(input.efectivoContadoCentavos) - esperado).toString(), cerradaEn: dates[0].cerradaEn } };
        await query(c, `INSERT INTO rf09_auditoria_caja (caja_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,'cierre','cierre de caja',UTC_TIMESTAMP(6))`, [id, actor.id]);
        await finish(c, input.clave, result); return result;
      });
    },
    async operacion(actor, clave) {
      actorRole(actor, ['cajero']); if (!validUuid(clave)) fail('INVALIDO');
      return tx(async (c) => {
        const rows = await query(c, 'SELECT clave,tipo,estado,resultado FROM rf09_operaciones WHERE clave=? AND actor_id=?', [clave, actor.id]);
        if (!rows.length) fail('NO_EXISTE'); if (rows.length !== 1) fail('INVARIANTE');
        const row = rows[0]; if (!['pendiente', 'incierto', 'completado'].includes(row.estado)) fail('INVARIANTE');
        const result = { clave: row.clave, tipo: row.tipo, estado: row.estado };
        if (row.estado === 'completado') { result.resultado = parse(row.resultado); if (!result.resultado) fail('INVARIANTE'); }
        return { operacion: result };
      });
    }
  });
}
module.exports = { createCajaRf09 };
