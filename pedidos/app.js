'use strict';

const express = require('express');
const { createAuthorization } = require('../catalogo/authorization');
const { idValid } = require('../catalogo/app');
const { centavos } = require('./reglas');
const { healthRoutes } = require('../routes/health');
const { notFound, serverError } = require('../middleware/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const COUPON = /^[A-Za-z0-9_-]{1,64}$/;
const exact = (body, keys) => body && typeof body === 'object' && !Array.isArray(body) &&
  Object.keys(body).length === keys.length && keys.every((key) => Object.hasOwn(body, key));
const quantity = (value) => Number.isInteger(value) && value > 0 && value <= 2147483647;
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim();
const unavailable = (res) => res.status(503).json({ error: 'Servicio no disponible' });
const invalid = (res) => res.status(400).json({ error: 'Datos inválidos' });

const STATUS = Object.freeze({
  DENEGADO: 403, NO_EXISTE: 404, INVALIDO: 400, CARRITO: 409, CUPON: 409, METODO: 409,
  PRECIO: 409, STOCK: 409, RESERVA: 409, TRANSICION: 409, VENCIDA: 409, CONFLICTO: 409,
  CANCELACION_BLOQUEADA: 409, INCIERTO: 503, NO_DISPONIBLE: 503, INVARIANTE: 503, COMMIT_UNKNOWN: 503
});
const MESSAGE = Object.freeze({
  DENEGADO: 'Acceso denegado', NO_EXISTE: 'No encontrado', INVALIDO: 'Datos inválidos',
  CARRITO: 'El carrito cambió', CUPON: 'Cupón inválido', METODO: 'Método de pago no disponible',
  PRECIO: 'El precio cambió. Revisa tu carrito', STOCK: 'Producto no disponible',
  RESERVA: 'La reserva no está disponible', TRANSICION: 'Transición no permitida',
  VENCIDA: 'La reserva venció', CONFLICTO: 'Conflicto', INCIERTO: 'Resultado por confirmar',
  CANCELACION_BLOQUEADA: 'No se puede cancelar: el pedido ya tiene un cobro registrado. ' +
    'Confirma la entrega o revisa el pago con el administrador.'
});
function reject(res, error) {
  const code = error && error.code;
  if (code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Conflicto' });
  const status = STATUS[code] || 503;
  const body = { error: MESSAGE[code] || 'Servicio no disponible' };
  if (code === 'INCIERTO') body.incierto = true;
  if (code === 'CANCELACION_BLOQUEADA') body.codigo = 'CANCELACION_BLOQUEADA';
  return res.status(status).json(body);
}

// Vista pública: el cliente no recibe identificadores internos de reserva ni
// datos de otros clientes; el personal recibe la trazabilidad autorizada.
function orderView(order, role) {
  const base = {
    id: order.id, estado: order.estado, modalidad: order.modalidad, metodoPago: order.metodoPago,
    direccion: order.direccion, subtotalCentavos: order.subtotalCentavos,
    descuentoCentavos: order.descuentoCentavos, tarifaCentavos: order.tarifaCentavos,
    totalCentavos: order.totalCentavos, creadoEn: order.creadoEn, items: order.items
  };
  // Señal para que las interfaces no ofrezcan cancelar un pedido con cobro
  // registrado. Solo aparece cuando la barrera está activa; el servidor sigue
  // siendo la autoridad y valida la cancelación en cada solicitud.
  if (Object.hasOwn(order, 'cobroIntentoId') || Object.hasOwn(order, 'cobroEstado')) {
    base.cobroProtegido = !(order.cobroIntentoId === null && order.cobroEstado === null);
  }
  if (role === 'cliente') {
    base.historial = order.historial.map(({ accion, motivo, ocurridoEn }) => ({ accion, motivo, ocurridoEn }));
    return base;
  }
  base.clienteId = order.clienteId;
  base.reserva = order.reserva;
  base.historial = order.historial;
  return base;
}

function createApp({ repository, catalog, orders, configuracion = null, authorize = createAuthorization(), cobroInterno = null, pagosAuth = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(healthRoutes('pedidos'));
  app.use('/api/pedidos/configuracion', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/pedidos/resumen', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '8kb', strict: true }));
  if (cobroInterno && pagosAuth && typeof pagosAuth.middleware === 'function') {
    const internal = (fn) => async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!UUID.test(req.params.id) || !exact(req.body, ['actor', 'clave']) ||
          !req.body.actor || !exact(req.body.actor, ['id', 'rol']) ||
          typeof req.body.actor.id !== 'string' || !/^[1-9][0-9]{0,19}$/.test(req.body.actor.id) ||
          !['administrador', 'cliente'].includes(req.body.actor.rol) ||
          !(req.body.clave === null || (typeof req.body.clave === 'string' && UUID.test(req.body.clave)))) return invalid(res);
      try { return res.json({ resultado: await fn(req.body.actor, req.params.id, req.body.clave) }); }
      catch (error) { return reject(res, error); }
    };
    app.post('/api/pedidos/interno/cobro/:id/retener', pagosAuth.middleware, internal((a, id, k) => cobroInterno.retener(a, id, k)));
    app.post('/api/pedidos/interno/cobro/:id/registrar', pagosAuth.middleware, internal((a, id, k) => cobroInterno.registrar(a, id, k)));
    app.post('/api/pedidos/interno/cobro/:id/consultar', pagosAuth.middleware, internal((a, id) => cobroInterno.ver(a, id)));
  }
  const read = authorize(['cliente']);
  const write = authorize(['cliente'], true);
  const userRead = authorize(['cliente', 'administrador', 'cajero']);
  const cancelWrite = authorize(['cliente', 'administrador'], true);
  const staffWrite = authorize(['administrador', 'cajero'], true);
  const adminWrite = authorize(['administrador'], true);
  const adminRead = authorize(['administrador']);
  const run = (fn) => async (req, res) => {
    try {
      if (!repository || typeof catalog !== 'function') return unavailable(res);
      return await fn(req, res, req.catalogoActor.id);
    } catch (error) {
      if (error && error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Conflicto' });
      return unavailable(res);
    }
  };
  const orderRun = (fn) => async (req, res) => {
    try {
      if (!orders) return unavailable(res);
      return await fn(req, res, req.catalogoActor);
    } catch (error) { return reject(res, error); }
  };
  const available = async (id, n) => {
    const product = await catalog(id);
    if (!product || product.stockDisponible < n) return false;
    centavos(product.precio);
    return true;
  };
  // Servicio de pedidos cerrado: responde 503 antes de exigir sesión, igual que
  // el resto del módulo cuando la configuración está incompleta.
  const orderReady = (req, res, next) => orders ? next() : unavailable(res);

  app.get('/api/pedidos/resumen', adminRead, async (req, res) => {
    try {
      if (!repository || typeof repository.contarPedidos !== 'function') return unavailable(res);
      const totalPedidos = await repository.contarPedidos();
      if (!Number.isSafeInteger(totalPedidos) || totalPedidos < 0) return unavailable(res);
      return res.json({ totalPedidos });
    } catch (_) { return unavailable(res); }
  });

  app.get('/api/pedidos/configuracion', adminRead, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!configuracion) return unavailable(res);
      const row = await configuracion.obtenerConfiguracion(req.catalogoActor);
      if ([row.nombreComercial, row.direccion, row.telefono, row.horarios].every((value) => value === null)) {
        return res.json({ configuracion: null, tarifaCentavos: row.tarifaCentavos });
      }
      return res.json({ configuracion: row });
    } catch (error) { return reject(res, error); }
  });
  app.put('/api/pedidos/configuracion', adminWrite, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (!configuracion) return unavailable(res);
      return res.json({ configuracion: await configuracion.guardarConfiguracion(req.catalogoActor, req.body) });
    } catch (error) { return reject(res, error); }
  });

  // Código de cupón: solo vista previa. El descuento definitivo se calcula y
  // vuelve a validar al confirmar el pedido; el carrito no lo persiste.
  app.post('/api/pedidos/carrito/cupon', orderReady, write, orderRun(async (req, res, actor) => {
    if (!exact(req.body, ['codigo']) || typeof req.body.codigo !== 'string' || !COUPON.test(req.body.codigo)) return invalid(res);
    return res.set('Cache-Control', 'no-store').json(await orders.cupon(actor, req.body.codigo));
  }));

  app.get('/api/pedidos/carrito', read, run(async (req, res, owner) => {
    const rows = await repository.list(owner);
    let total = 0n;
    const items = [];
    for (const row of rows) {
      if (!idValid(row.productoId) || !quantity(row.cantidad)) throw new Error();
      const product = await catalog(row.productoId);
      if (!product) return res.status(409).json({ error: 'Producto no disponible' });
      const amount = centavos(product.precio) * BigInt(row.cantidad);
      total += amount;
      items.push({ productoId: row.productoId, nombre: product.nombre, cantidad: row.cantidad,
        precio: product.precio, stockDisponible: product.stockDisponible, subtotalCentavos: amount.toString() });
    }
    return res.set('Cache-Control', 'no-store').json({ items, subtotalCentavos: total.toString() });
  }));
  app.post('/api/pedidos/carrito/items', write, run(async (req, res, owner) => {
    if (!exact(req.body, ['productoId', 'cantidad']) || !idValid(req.body.productoId) || !quantity(req.body.cantidad)) return invalid(res);
    if (!await available(req.body.productoId, req.body.cantidad)) return res.status(409).json({ error: 'Producto no disponible' });
    await repository.add(owner, req.body.productoId, req.body.cantidad);
    return res.status(204).end();
  }));
  app.put('/api/pedidos/carrito/items/:productoId', write, run(async (req, res, owner) => {
    if (!idValid(req.params.productoId) || !exact(req.body, ['cantidad']) || !quantity(req.body.cantidad)) return invalid(res);
    if (!await available(req.params.productoId, req.body.cantidad)) return res.status(409).json({ error: 'Producto no disponible' });
    if (!await repository.update(owner, req.params.productoId, req.body.cantidad)) return res.status(404).json({ error: 'No encontrado' });
    return res.status(204).end();
  }));
  app.delete('/api/pedidos/carrito/items/:productoId', write, run(async (req, res, owner) => {
    if (!idValid(req.params.productoId)) return invalid(res);
    if (!await repository.remove(owner, req.params.productoId)) return res.status(404).json({ error: 'No encontrado' });
    return res.status(204).end();
  }));
  app.delete('/api/pedidos/carrito', write, run(async (req, res, owner) => {
    await repository.clear(owner);
    return res.status(204).end();
  }));

  // Confirmación de pedido en efectivo. El servidor toma precios y existencias
  // de Catálogo; el cuerpo solo aporta modalidad, dirección, cupón y la clave
  // idempotente. No se aceptan importes, identidad ni descuentos del cliente.
  app.post('/api/pedidos', orderReady, write, orderRun(async (req, res, actor) => {
    const body = req.body;
    if (!exact(body, ['clave', 'modalidad', 'direccion', 'metodoPago', 'cupon']) ||
        typeof body.clave !== 'string' || !UUID.test(body.clave) ||
        !['retiro', 'domicilio'].includes(body.modalidad) ||
        !(body.direccion === null || text(body.direccion, 500)) ||
        (body.modalidad === 'retiro' && body.direccion !== null) ||
        (body.modalidad === 'domicilio' && !text(body.direccion, 500)) ||
        !['efectivo', 'tarjeta', 'transferencia'].includes(body.metodoPago) ||
        !(body.cupon === null || (typeof body.cupon === 'string' && COUPON.test(body.cupon)))) return invalid(res);
    const result = await orders.comprar(actor, body);
    if (result.uncertain) {
      return res.status(202).set('Cache-Control', 'no-store').json({
        pedido: orderView(result.order, actor.rol), estado: 'pendiente_reconciliacion', repetido: false
      });
    }
    return res.status(result.repetido ? 200 : 201).set('Cache-Control', 'no-store')
      .json({ pedido: orderView(result.order, actor.rol), repetido: result.repetido });
  }));

  app.get('/api/pedidos', orderReady, userRead, orderRun(async (req, res, actor) => {
    const items = await orders.listar(actor);
    return res.set('Cache-Control', 'no-store').json({ items });
  }));

  app.get('/api/pedidos/:id', orderReady, userRead, orderRun(async (req, res, actor) => {
    if (!UUID.test(req.params.id)) return invalid(res);
    const order = await orders.ver(actor, req.params.id);
    if (!order) return res.status(404).json({ error: 'No encontrado' });
    return res.set('Cache-Control', 'no-store').json({ pedido: orderView(order, actor.rol) });
  }));

  app.post('/api/pedidos/:id/cancelar', orderReady, cancelWrite, orderRun(async (req, res, actor) => {
    if (!UUID.test(req.params.id)) return invalid(res);
    const body = req.body === undefined ? {} : req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length > 1 ||
        (Object.keys(body).length === 1 && !text(body.motivo, 500))) return invalid(res);
    const motivo = body.motivo === undefined ? 'cancelacion_solicitada' : body.motivo;
    const result = await orders.avanzar(actor, req.params.id, 'cancelar', motivo);
    return res.set('Cache-Control', 'no-store').json({
      pedido: orderView(result.order, actor.rol), liberacionPendiente: !!result.releasePending
    });
  }));

  app.post('/api/pedidos/:id/estado', orderReady, staffWrite, orderRun(async (req, res, actor) => {
    if (!UUID.test(req.params.id) || !exact(req.body, ['accion', 'motivo']) ||
        !['confirmar', 'preparar', 'listo', 'reparto', 'entregar', 'cancelar'].includes(req.body.accion) ||
        !text(req.body.motivo, 500)) return invalid(res);
    const result = await orders.avanzar(actor, req.params.id, req.body.accion, req.body.motivo);
    return res.set('Cache-Control', 'no-store').json({
      pedido: orderView(result.order, actor.rol), consumoPendiente: !!result.consumePending
    });
  }));

  // Reconciliación manual de un resultado incierto; no confirma pagos.
  app.post('/api/pedidos/:id/reconciliar', orderReady, adminWrite, orderRun(async (req, res, actor) => {
    if (!UUID.test(req.params.id) || !exact(req.body, ['motivo']) || !text(req.body.motivo, 500)) return invalid(res);
    const result = await orders.reconciliar(actor, req.params.id, req.body.motivo);
    return res.set('Cache-Control', 'no-store').json({
      pedido: orderView(result.order, actor.rol), accion: result.accion
    });
  }));

  app.use('/api/pedidos', (req, res) => unavailable(res));
  app.use(notFound);
  app.use(serverError);
  return app;
}
module.exports = { createApp };
