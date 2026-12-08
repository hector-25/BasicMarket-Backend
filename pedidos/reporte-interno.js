'use strict';
const express = require('express');
const { periodo } = require('../reportes/periodo');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const amount = (s) => typeof s === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(s);
const limit = (rows) => { if (!Array.isArray(rows) || rows.length > 10000) throw Error('Datos incompletos'); return rows; };

function createReporteInterno({ pool, serviceAuth } = {}) {
  if (!pool || typeof pool.getConnection !== 'function' || !serviceAuth || typeof serviceAuth.middleware !== 'function') throw Error('Configuración inválida');
  const router = express.Router();
  router.get('/api/interno/pedidos/reporte', serviceAuth.middleware, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const p = periodo(req.query); if (!p) return res.status(400).json({ error: 'Datos inválidos' });
    let c; let done = false;
    try {
      c = await pool.getConnection();
      await c.query("SET time_zone = '+00:00'");
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const args = [p.inicioUtc.slice(0, 19).replace('T', ' '), p.finUtc.slice(0, 19).replace('T', ' ')];
      const [pedidos] = await c.execute("SELECT id,estado,modalidad,metodo_pago metodoPago,CAST(total_centavos AS CHAR) totalCentavos,DATE_FORMAT(creado_en,'%Y-%m-%dT%H:%i:%s.%fZ') creadoEn FROM pedidos WHERE creado_en>=? AND creado_en<? ORDER BY id LIMIT 10001", args);
      const [ventas] = await c.execute("SELECT id,caja_id cajaId,estado,CAST(total_centavos AS CHAR) totalCentavos,DATE_FORMAT(creada_en,'%Y-%m-%dT%H:%i:%s.%fZ') creadaEn FROM rf09_ventas WHERE creada_en>=? AND creada_en<? ORDER BY id LIMIT 10001", args);
      const [cajas] = await c.execute("SELECT c.id,CAST(c.cajero_id AS CHAR) cajeroId,c.estado,CAST(c.saldo_inicial AS CHAR) saldoInicialCentavos,DATE_FORMAT(c.abierta_en,'%Y-%m-%dT%H:%i:%s.%fZ') abiertaEn,DATE_FORMAT(c.cerrada_en,'%Y-%m-%dT%H:%i:%s.%fZ') cerradaEn,o.resultado cierre FROM rf09_cajas c LEFT JOIN rf09_operaciones o ON o.tipo='cierre' AND o.estado='completado' AND JSON_UNQUOTE(JSON_EXTRACT(o.resultado,'$.caja.id'))=c.id WHERE (c.abierta_en>=? AND c.abierta_en<?) OR (c.cerrada_en>=? AND c.cerrada_en<?) ORDER BY c.id LIMIT 10001", [...args, ...args]);
      limit(pedidos); limit(ventas); limit(cajas);
      if (pedidos.some((r) => !UUID.test(r.id) || !amount(r.totalCentavos) || typeof r.estado !== 'string' || !['retiro', 'domicilio'].includes(r.modalidad) || !['efectivo', 'transferencia', 'tarjeta'].includes(r.metodoPago)) || ventas.some((r) => !UUID.test(r.id) || !UUID.test(r.cajaId) || !amount(r.totalCentavos)) || new Set(cajas.map((r) => r.id)).size !== cajas.length) throw Error('Datos incompletos');
      for (const caja of cajas) {
        if (!UUID.test(caja.id) || !amount(caja.saldoInicialCentavos)) throw Error('Caja inválida');
        let cierre = caja.cierre; if (typeof cierre === 'string') cierre = JSON.parse(cierre);
        if (cierre !== null && (!cierre || !cierre.caja || cierre.caja.id !== caja.id || cierre.caja.estado !== 'cerrada' || caja.estado !== 'cerrada')) throw Error('Cierre inválido');
        for (const campo of ['ingresosCentavos', 'efectivoEsperadoCentavos', 'efectivoContadoCentavos', 'diferenciaCentavos']) {
          const valor = cierre === null ? null : cierre.caja[campo] ?? null;
          if (valor !== null && (campo === 'diferenciaCentavos' ? typeof valor !== 'string' || !/^-?(0|[1-9][0-9]{0,19})$/.test(valor) : !amount(valor))) throw Error('Cierre inválido');
          caja[campo] = valor;
        }
        delete caja.cierre;
      }
      await c.commit(); done = true; return res.json({ pedidos, ventas, cajas });
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    finally { if (c) { if (done) c.release(); else c.destroy(); } }
  });
  router.get('/api/interno/pedidos/reporte-lookup', serviceAuth.middleware, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (Object.keys(req.query).join(',') !== 'ids' || typeof req.query.ids !== 'string') return res.status(400).json({ error: 'Datos inválidos' });
    const ids = req.query.ids.split(',');
    if (!ids.length || ids.length > 100 || ids.some((id) => !UUID.test(id)) || new Set(ids).size !== ids.length) return res.status(400).json({ error: 'Datos inválidos' });
    let c; let done = false;
    try {
      c = await pool.getConnection();
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      const placeholders = ids.map(() => '?').join(',');
      const [pedidos] = await c.execute(`SELECT id,estado,CAST(total_centavos AS CHAR) totalCentavos FROM pedidos WHERE id IN (${placeholders})`, ids);
      const [ventas] = await c.execute(`SELECT id,estado,CAST(total_centavos AS CHAR) totalCentavos FROM rf09_ventas WHERE id IN (${placeholders})`, ids);
      if (!Array.isArray(pedidos) || !Array.isArray(ventas) || pedidos.length > ids.length || ventas.length > ids.length || [...pedidos, ...ventas].some((r) => !ids.includes(r.id) || !amount(r.totalCentavos) || typeof r.estado !== 'string')) throw Error('Datos incompletos');
      await c.commit(); done = true; return res.json({ pedidos, ventas });
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    finally { if (c) { if (done) c.release(); else c.destroy(); } }
  });
  return router;
}
module.exports = { createReporteInterno };
