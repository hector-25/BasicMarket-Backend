'use strict';

const express = require('express');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[1-9][0-9]{0,19}$/;

// Frontera candidata: el servidor solo la compone con el flag habilitado.
// Requiere la migración 008 y revisión de la guardia persistente en todas las
// instancias antes de usarla; la comprobación por nombre no prueba su contenido.
function createVentaPresencialRouter({ serviceAuth, venta } = {}) {
  if (!serviceAuth || typeof serviceAuth.middleware !== 'function' || !venta ||
      typeof venta.proteger !== 'function' || typeof venta.consumir !== 'function' || typeof venta.consultar !== 'function') throw new Error('Configuración inválida');
  const router = express.Router();
  router.use(serviceAuth.middleware);
  router.use(express.json({ limit: '8kb', strict: true }));
  router.get('/ventas-presenciales/:id', async (req, res) => {
    if (!UUID.test(req.params.id) || Object.keys(req.query).length) return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
    try { return res.json({ reserva: await venta.consultar(req.params.id) }); }
    catch (error) {
      if (error && error.code === 'NO_EXISTE') return res.status(404).json({ error: 'No encontrado', codigo: 'NO_EXISTE' });
      return res.status(503).json({ error: 'Servicio no disponible' });
    }
  });
  for (const action of ['proteger', 'consumir']) {
    router.post(`/ventas-presenciales/:id/${action}`, async (req, res) => {
      const body = req.body;
      if (!UUID.test(req.params.id) || !body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).length !== 1 || typeof body.actorId !== 'string' || !ID.test(body.actorId) ||
          BigInt(body.actorId) > 18446744073709551615n) return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
      try { return res.json({ reserva: await venta[action](req.params.id, body.actorId) }); }
      catch (error) {
        if (error && error.code === 'INVALIDO') return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
        if (error && error.code === 'DENEGADO') return res.status(403).json({ error: 'No autorizado', codigo: 'DENEGADO' });
        if (error && ['TRANSICION', 'VENCIDA'].includes(error.code)) return res.status(409).json({ error: 'Operación rechazada', codigo: error.code });
        return res.status(503).json({ error: 'Resultado por confirmar', incierto: true });
      }
    });
  }
  return router;
}
module.exports = { createVentaPresencialRouter };
