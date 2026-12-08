'use strict';

const express = require('express');

// Lectura propia de Catálogo; jamás expone movimientos ni datos de clientes.
function createReporteInterno({ pool, serviceAuth } = {}) {
  if (!pool || typeof pool.execute !== 'function' || !serviceAuth || typeof serviceAuth.middleware !== 'function') throw new Error('Configuración inválida');
  const router = express.Router();
  router.get('/reporte-inventario', serviceAuth.middleware, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (Object.keys(req.query).length) return res.status(400).json({ error: 'Datos inválidos' });
    try {
      const [rows] = await pool.execute('SELECT CAST(p.id AS CHAR) id,p.codigo,p.nombre,p.activo,p.stock_minimo stockMinimo,i.disponible,i.reservado FROM productos p LEFT JOIN inventario i ON i.producto_id=p.id ORDER BY p.id LIMIT 10001', []);
      if (!Array.isArray(rows) || rows.length > 10000 || rows.some((r) => typeof r.id !== 'string' || !/^[1-9][0-9]*$/.test(r.id) || typeof r.codigo !== 'string' || typeof r.nombre !== 'string' || ![0, 1].includes(r.activo) || !Number.isSafeInteger(r.stockMinimo) || r.stockMinimo < 0 || !Number.isSafeInteger(r.disponible) || r.disponible < 0 || !Number.isSafeInteger(r.reservado) || r.reservado < 0)) throw new Error('Inventario incompleto');
      return res.json({ items: rows.map((r) => ({ ...r, activo: Boolean(r.activo), stockBajo: r.disponible <= r.stockMinimo })) });
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  });
  return router;
}
module.exports = { createReporteInterno };
