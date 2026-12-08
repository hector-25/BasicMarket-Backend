'use strict';

// Adaptador candidato: las evidencias provienen de los puertos autenticados,
// no de una solicitud HTTP. No habilitar sin revisar las guardias distribuidas.
const { idValid } = require('../catalogo/app');
const { centavos } = require('./reglas');
const canonical = (v) => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const fail = (code = 'INVARIANTE') => { throw Object.assign(new Error('Operación no disponible'), { code }); };
const parse = (value) => { try { return typeof value === 'string' ? JSON.parse(value) : value; } catch (_) { return fail(); } };
const amount = (value) => typeof value === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(value) && BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER);

function createVentaFasesStore({ pool } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  async function tx(work) {
    const c = await pool.getConnection(); let phase = 'begin';
    try { await c.beginTransaction(); phase = 'work'; const result = await work(c); phase = 'commit'; await c.commit(); phase = 'done'; return result; }
    catch (e) { if (phase === 'work') { try { await c.rollback(); phase = 'rolledback'; } catch (_) {} } if (phase === 'commit') e.code = 'INCIERTO'; throw e; }
    finally { if (phase === 'done' || phase === 'rolledback') c.release(); else c.destroy(); }
  }
  async function query(c, sql, args = []) { const [rows] = await c.execute(sql, args); return rows; }
  async function lock(c, actor, clave) {
    if (!actor || actor.rol !== 'cajero' || !idValid(actor.id)) fail('DENEGADO');
    if (typeof clave !== 'string' || !UUID.test(clave)) fail('INVALIDO');
    const operations = await query(c, 'SELECT CAST(actor_id AS CHAR) actorId,tipo,estado,resultado FROM rf09_operaciones WHERE clave=? FOR UPDATE', [clave]);
    if (operations.length !== 1) fail('INCIERTO');
    const op = operations[0]; if (op.actorId !== actor.id || op.tipo !== 'venta') fail('DENEGADO');
    const refs = await query(c, 'SELECT caja_id cajaId FROM rf09_ventas WHERE clave=?', [clave]);
    if (refs.length !== 1) fail();
    const boxes = await query(c, 'SELECT CAST(cajero_id AS CHAR) cajeroId,estado FROM rf09_cajas WHERE id=? FOR UPDATE', [refs[0].cajaId]);
    if (boxes.length !== 1 || boxes[0].cajeroId !== actor.id) fail('DENEGADO');
    const rows = await query(c, `SELECT id,clave,caja_id cajaId,CAST(cajero_id AS CHAR) actorId,estado,fase,
      CAST(total_centavos AS CHAR) totalCentavos,solicitud,cotizacion,evidencia_reserva reserva,evidencia_pago pago,resultado,
      DATE_FORMAT(creada_en,'%Y-%m-%dT%H:%i:%s.%fZ') creadaEn FROM rf09_ventas WHERE clave=? FOR UPDATE`, [clave]);
    if (rows.length !== 1) fail();
    const v = rows[0]; v.solicitud = parse(v.solicitud); v.cotizacion = parse(v.cotizacion); v.reserva = parse(v.reserva); v.pago = parse(v.pago); v.resultado = parse(v.resultado);
    if (v.clave !== clave || v.actorId !== actor.id || v.cajaId !== refs[0].cajaId || !UUID.test(v.id) || !v.solicitud || v.solicitud.cajaId !== v.cajaId ||
        !Array.isArray(v.solicitud.items) || !amount(v.totalCentavos) || v.totalCentavos !== v.solicitud.totalEsperadoCentavos || !amount(v.solicitud.efectivoRecibidoCentavos) ||
        BigInt(v.solicitud.efectivoRecibidoCentavos) < BigInt(v.totalCentavos)) fail();
    if (v.fase === 'completada') {
      if (v.estado !== 'completada' || op.estado !== 'completado' || !v.resultado || !equal(parse(op.resultado), { venta: v.resultado })) fail();
    } else if (v.estado !== 'pendiente' || op.estado !== 'pendiente' || boxes[0].estado !== 'abierta') fail('INCIERTO');
    return { ...v, items: v.solicitud.items, totalEsperadoCentavos: v.solicitud.totalEsperadoCentavos,
      efectivoRecibidoCentavos: v.solicitud.efectivoRecibidoCentavos, resultado: v.resultado ? { venta: v.resultado } : null };
  }
  function reservation(v, r) {
    if (!r || r.id !== v.clave || r.estado !== 'reservada' || r.totalCentavos !== v.totalCentavos || !Array.isArray(r.items) || r.items.length !== v.items.length) fail('INCIERTO');
    const seen = new Set(); let total = 0n;
    for (const item of r.items) {
      const original = item && v.items.find((i) => i.productoId === item.productoId);
      if (!original || seen.has(item.productoId) || item.cantidad !== original.cantidad || !Number.isInteger(item.cantidad) || item.cantidad < 1) fail('INCIERTO');
      seen.add(item.productoId); let price; try { price = centavos(item.precio); } catch (_) { fail('INCIERTO'); }
      total += price * BigInt(item.cantidad);
    }
    if (total.toString() !== v.totalCentavos) fail('INCIERTO');
  }
  function payment(v, p) {
    if (!p || p.estado !== 'pagado' || p.clave !== v.clave || p.reservaId !== v.clave || p.ventaId !== v.id || p.cajaId !== v.cajaId || p.cajeroId !== v.actorId || p.importeCentavos !== v.totalCentavos) fail('INCIERTO');
  }
  async function advance(c, v, phase, column, evidence) {
    const fields = column ? `,${column}=?` : '';
    const params = column ? [phase, JSON.stringify(evidence), v.clave, v.fase] : [phase, v.clave, v.fase];
    const updated = await query(c, `UPDATE rf09_ventas SET fase=?${fields} WHERE clave=? AND fase=?`, params);
    if (updated.affectedRows !== 1) fail();
    await query(c, `INSERT INTO rf09_auditoria_venta (venta_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,'venta presencial',UTC_TIMESTAMP(6))`, [v.id, v.actorId, phase]);
  }
  return Object.freeze({
    obtener: (actor, clave) => tx((c) => lock(c, actor, clave)),
    registrarReserva: (actor, clave, r) => tx(async (c) => { const v = await lock(c, actor, clave); reservation(v, r); if (v.fase === 'reservada' && equal(v.reserva, r)) return; if (v.fase !== 'preparada') fail('INCIERTO'); await advance(c, v, 'reservada', 'evidencia_reserva', r); }),
    retenerCobro: (actor, clave) => tx(async (c) => { const v = await lock(c, actor, clave); reservation(v, v.reserva); if (v.fase === 'cobro_retenido') return; if (v.fase !== 'reservada') fail('INCIERTO'); await advance(c, v, 'cobro_retenido'); }),
    registrarPago: (actor, clave, p) => tx(async (c) => { const v = await lock(c, actor, clave); reservation(v, v.reserva); payment(v, p); if (v.fase === 'pagada' && equal(v.pago, p)) return; if (v.fase !== 'cobro_retenido') fail('INCIERTO'); await advance(c, v, 'pagada', 'evidencia_pago', p); }),
    completar: (actor, clave, p, consumed) => tx(async (c) => {
      const v = await lock(c, actor, clave); if (v.fase === 'completada') return v.resultado;
      reservation(v, v.reserva); payment(v, p); payment(v, v.pago);
      if (v.fase !== 'pagada' || !consumed || consumed.id !== clave || consumed.estado !== 'consumida' || !v.cotizacion || !Array.isArray(v.cotizacion.items) || !v.creadaEn) fail('INCIERTO');
      const items = v.reserva.items.map((item) => { const quoted = v.cotizacion.items.find((q) => q.productoId === item.productoId); if (!quoted || typeof quoted.nombre !== 'string') fail(); const precio = centavos(item.precio); return { productoId: item.productoId, nombre: quoted.nombre, cantidad: item.cantidad, precioUnitarioCentavos: precio.toString(), subtotalCentavos: (precio * BigInt(item.cantidad)).toString() }; });
      const venta = { id: v.id, cajaId: v.cajaId, estado: 'completada', items, totalCentavos: v.totalCentavos, efectivoRecibidoCentavos: v.efectivoRecibidoCentavos, cambioCentavos: (BigInt(v.efectivoRecibidoCentavos) - BigInt(v.totalCentavos)).toString(), creadaEn: v.creadaEn };
      const result = { venta };
      const updated = await query(c, `UPDATE rf09_ventas SET fase='completada',estado='completada',resultado=? WHERE clave=? AND fase='pagada' AND estado='pendiente'`, [JSON.stringify(venta), clave]);
      if (updated.affectedRows !== 1) fail();
      const op = await query(c, `UPDATE rf09_operaciones SET estado='completado',resultado=? WHERE clave=? AND estado='pendiente'`, [JSON.stringify(result), clave]);
      if (op.affectedRows !== 1) fail();
      await query(c, `INSERT INTO rf09_auditoria_venta (venta_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,'completada','venta presencial',UTC_TIMESTAMP(6))`, [v.id, v.actorId]);
      return result;
    })
  });
}
module.exports = { createVentaFasesStore };
