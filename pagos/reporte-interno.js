'use strict';

const express = require('express');
const { periodo } = require('../reportes/periodo');

// La fecha de cobro presencial solo existe en su auditoría transaccional.
function createReporteInterno({ pool, serviceAuth } = {}) {
  if (!pool || typeof pool.getConnection !== 'function' || !serviceAuth || typeof serviceAuth.middleware !== 'function') throw new Error('Configuración inválida');
  const router = express.Router();
  router.get('/api/interno/pagos/reporte', serviceAuth.middleware, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const p = periodo(req.query);
    if (!p) return res.status(400).json({ error: 'Datos inválidos' });
    let conn; let finalizada = false;
    try {
      conn = await pool.getConnection();
      await conn.query("SET time_zone = '+00:00'");
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      // Revisar toda la integridad antes de filtrar: una fecha ausente no puede
      // usarse para decidir que el pago pertenece a otro periodo.
      const [inconsistencias] = await conn.execute(`SELECT
        (SELECT COUNT(*) FROM intento_pago i WHERE i.estado='pagado' AND (SELECT COUNT(*) FROM auditoria_pago a WHERE a.intento_id=i.id AND a.accion='confirmar_efectivo')<>1) +
        (SELECT COUNT(*) FROM pago_presencial p WHERE p.estado='pagado' AND (SELECT COUNT(*) FROM auditoria_pago_presencial a WHERE a.clave=p.clave AND a.accion='confirmar_efectivo')<>1) AS total`, []);
      if (!Array.isArray(inconsistencias) || inconsistencias.length !== 1 || String(inconsistencias[0].total) !== '0') throw new Error('Auditoría inconsistente');
      const from = p.inicioUtc.slice(0, 19).replace('T', ' '); const until = p.finUtc.slice(0, 19).replace('T', ' ');
      const [rows] = await conn.execute(`SELECT i.id,i.pedido_id pedidoId,NULL ventaId,i.metodo,i.estado,CAST(i.importe_centavos AS CHAR) importeCentavos,DATE_FORMAT(a.creado_en,'%Y-%m-%dT%H:%i:%s.%fZ') confirmadoEn
        FROM intento_pago i JOIN auditoria_pago a ON a.intento_id=i.id AND a.accion='confirmar_efectivo'
        WHERE i.estado='pagado' AND a.creado_en>=? AND a.creado_en<?
        UNION ALL
        SELECT p.id,NULL pedidoId,p.venta_id ventaId,'efectivo' metodo,p.estado,CAST(p.importe_centavos AS CHAR) importeCentavos,DATE_FORMAT(a.creado_en,'%Y-%m-%dT%H:%i:%s.%fZ') confirmadoEn
        FROM pago_presencial p JOIN auditoria_pago_presencial a ON a.clave=p.clave AND a.accion='confirmar_efectivo'
        WHERE p.estado='pagado' AND a.creado_en>=? AND a.creado_en<? LIMIT 10001`, [from, until, from, until]);
      if (!Array.isArray(rows) || rows.length > 10000 || rows.some((r) => typeof r.id !== 'string' || r.estado !== 'pagado' || typeof r.importeCentavos !== 'string' || !/^[1-9][0-9]*$/.test(r.importeCentavos) || typeof r.confirmadoEn !== 'string')) throw new Error('Datos incompletos');
      await conn.commit(); finalizada = true;
      return res.json({ items: rows });
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    finally { if (conn) { if (finalizada) conn.release(); else conn.destroy(); } }
  });
  return router;
}
module.exports = { createReporteInterno };
