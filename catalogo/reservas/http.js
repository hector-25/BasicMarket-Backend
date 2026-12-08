'use strict';

const express = require('express');

// Frontera HTTP interna de reservas. No usa cookies ni acepta identidad de
// usuario desde cabeceras: exige la credencial de servicio y valida el cuerpo.
// Sin servicio de reservas configurado, todas las rutas responden cerrado.
const ID = /^[1-9][0-9]{0,19}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim();

const STATUS = Object.freeze({
  INVALIDO: 400,
  CONFLICTO: 409,
  STOCK_O_PRODUCTO: 409,
  PRECIO: 409,
  NO_EXISTE: 404,
  TRANSICION: 409,
  VENCIDA: 409,
  NO_DISPONIBLE: 503,
  INTEGRIDAD: 503
});
const CODE = Object.freeze({
  CONFLICTO: 'CONFLICTO',
  STOCK_O_PRODUCTO: 'STOCK',
  PRECIO: 'PRECIO',
  NO_EXISTE: 'NO_EXISTE',
  TRANSICION: 'TRANSICION',
  VENCIDA: 'VENCIDA',
  INVALIDO: 'INVALIDO'
});

function respond(res, promise, ok, terminalId = null) {
  return promise.then((value) => res.status(ok).json({ reserva: value })).catch((error) => {
    const code = error && error.code;
    if (code === 'COMMIT_INCIERTO') return res.status(503).json({ error: 'Resultado incierto', incierto: true });
    if (terminalId && error && error.rechazoTerminal === true && ['STOCK_O_PRODUCTO', 'PRECIO'].includes(code)) {
      return res.status(409).json({ codigo: 'RECHAZO_RESERVA_TERMINAL', reservaId: terminalId, motivo: code === 'PRECIO' ? 'PRECIO' : 'STOCK' });
    }
    const status = STATUS[code] || 503;
    const body = { error: status === 503 ? 'Servicio no disponible' : 'Operación rechazada', codigo: CODE[code] || 'NO_DISPONIBLE' };
    return res.status(status).json(body);
  });
}

function createReservationsRouter({ reservas, reservasTerminal = null, serviceAuth, limpieza = null, guardiaCobro = null } = {}) {
  if (typeof serviceAuth !== 'object' || typeof serviceAuth.middleware !== 'function') throw new Error('Configuración interna inválida');
  const router = express.Router();
  router.use(serviceAuth.middleware);
  router.use(express.json({ limit: '64kb', strict: true }));
  const unavailable = (res) => res.status(503).json({ error: 'Servicio no disponible' });

  router.post('/reservas/:id/proteger-cobro', (req, res) => {
    if (!guardiaCobro) return unavailable(res);
    if (!UUID.test(req.params.id) || !exact(req.body, [])) return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
    return respond(res, guardiaCobro.proteger(req.params.id), 200);
  });

  router.post('/reservas', (req, res) => {
    if (!reservas) return unavailable(res);
    const modo = req.get('x-rf03-rechazo-terminal');
    if (modo !== undefined && modo !== '1') return unavailable(res);
    if (modo === '1' && !reservasTerminal) return unavailable(res);
    const b = req.body;
    if (!exact(b, ['id', 'actorId', 'motivo', 'metodo', 'items']) || !UUID.test(b.id) ||
        typeof b.actorId !== 'string' || !ID.test(b.actorId) || !text(b.motivo, 500) ||
        b.metodo !== 'efectivo' || !Array.isArray(b.items) || b.items.length < 1 || b.items.length > 100 ||
        b.items.some((item) => !(exact(item, ['productoId', 'cantidad']) || exact(item, ['productoId', 'cantidad', 'precioCentavosEsperado'])) ||
          typeof item.productoId !== 'string' || !ID.test(item.productoId) ||
          !Number.isSafeInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647 ||
          (Object.hasOwn(item, 'precioCentavosEsperado') && (typeof item.precioCentavosEsperado !== 'string' || !/^(0|[1-9]\d{0,11})$/.test(item.precioCentavosEsperado)))) ||
        (b.items.some((item) => Object.hasOwn(item, 'precioCentavosEsperado')) && b.items.some((item) => !Object.hasOwn(item, 'precioCentavosEsperado')))) {
      return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
    }
    return respond(res, (modo === '1' ? reservasTerminal : reservas).crear(b), 200, modo === '1' ? b.id : null);
  });

  router.get('/reservas/:id', (req, res) => {
    if (!reservas) return unavailable(res);
    if (!UUID.test(req.params.id)) return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
    return reservas.consultar(req.params.id).then((value) => value
      ? res.status(200).json({ reserva: value })
      : res.status(404).json({ error: 'No encontrado', codigo: 'NO_EXISTE' }))
      .catch(() => unavailable(res));
  });

  router.post('/reservas/:id/confirmar', (req, res) => {
    if (!reservas) return unavailable(res);
    const b = req.body;
    if (!UUID.test(req.params.id) || !exact(b, ['actorId', 'motivo']) ||
        typeof b.actorId !== 'string' || !ID.test(b.actorId) || !text(b.motivo, 500)) {
      return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
    }
    return respond(res, reservas.confirmarEfectivo(req.params.id, b.actorId, b.motivo), 200);
  });

  for (const action of ['liberar', 'consumir']) {
    router.post(`/reservas/:id/${action}`, (req, res) => {
      if (!reservas) return unavailable(res);
      const b = req.body;
      if (!UUID.test(req.params.id) || !exact(b, ['actorId', 'motivo']) ||
          typeof b.actorId !== 'string' || !ID.test(b.actorId) || !text(b.motivo, 500)) {
        return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
      }
      return respond(res, reservas[action](req.params.id, b.actorId, b.motivo), 200);
    });
  }

  // Solo con la migración de sistema aplicada y revisada; si falta, la
  // operación falla cerrada y no atribuye la liberación a un usuario humano.
  router.post('/reservas/vencidas/limpiar', (req, res) => {
    if (!limpieza) return unavailable(res);
    const b = req.body === undefined ? {} : req.body;
    if (!exact(b, [])) return res.status(400).json({ error: 'Datos inválidos', codigo: 'INVALIDO' });
    return limpieza.liberarVencidas({ limite: 50 })
      .then((value) => res.status(200).json({ liberadas: value }))
      .catch(() => res.status(503).json({ error: 'Servicio no disponible' }));
  });

  return router;
}

module.exports = { createReservationsRouter };
