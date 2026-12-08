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
  SIN_REPARTIDOR: 409, PAGO_PENDIENTE: 409,
  CANCELACION_BLOQUEADA: 409, INCIERTO: 503, NO_DISPONIBLE: 503, INVARIANTE: 503, COMMIT_UNKNOWN: 503
});
const MESSAGE = Object.freeze({
  DENEGADO: 'Acceso denegado', NO_EXISTE: 'No encontrado', INVALIDO: 'Datos inválidos',
  CARRITO: 'El carrito cambió', CUPON: 'Cupón inválido', METODO: 'Método de pago no disponible',
  PRECIO: 'El precio cambió. Revisa tu carrito', STOCK: 'Producto no disponible',
  RESERVA: 'La reserva no está disponible', TRANSICION: 'Transición no permitida',
  VENCIDA: 'La reserva venció', CONFLICTO: 'Conflicto', INCIERTO: 'Resultado por confirmar',
  SIN_REPARTIDOR: 'Asigna un repartidor habilitado antes de despachar o entregar el pedido.',
  PAGO_PENDIENTE: 'Registra el pago del pedido antes de confirmar la entrega.',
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
  // Estado del cobro para el personal y el repartidor: permite saber si la
  // entrega está habilitada sin exponer el actor ni el intento internos.
  if (Object.hasOwn(order, 'cobroEstado')) base.cobroEstado = order.cobroEstado;
  if (Object.hasOwn(order, 'repartidorId')) base.repartidorId = order.repartidorId;
  if (Array.isArray(order.asignaciones)) base.asignaciones = order.asignaciones;
  return base;
}

function createApp({ repository, catalog, orders, configuracion = null, authorize = createAuthorization(), cobroInterno = null, pagosAuth = null, cotizacionPresencial = null, cotizacionCliente = null, cajaRf09 = null, guardiaPresencialAuth = null, guardiaPresencial = null, ventaPresencial = null, repartidorRf11 = false, reporteInterno = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(healthRoutes('pedidos'));
  if (reporteInterno) app.use(reporteInterno);
  app.use('/api/pedidos/configuracion', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/pedidos/resumen', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '8kb', strict: true }));
  if (guardiaPresencialAuth && typeof guardiaPresencialAuth.middleware === 'function') {
    app.get('/api/pedidos/interno/ventas-presenciales/:clave/guardia', guardiaPresencialAuth.middleware, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      try {
        if (!guardiaPresencial) throw new Error('No disponible');
        return res.json({ guardia: await guardiaPresencial(req.params.clave) });
      } catch (_) { return res.status(503).json({ error: 'Resultado por confirmar', incierto: true }); }
    });
  }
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
  const userRead = authorize(['cliente', 'administrador', 'cajero', 'repartidor']);
  const cancelWrite = authorize(['cliente', 'administrador'], true);
  const staffWrite = authorize(['administrador', 'cajero', 'repartidor'], true);
  const adminWrite = authorize(['administrador'], true);
  const adminRead = authorize(['administrador']);
  const cajeroWrite = authorize(['cajero'], true);
  // La emisión no reserva: aprobación y recuperación siguen cerradas hasta
  // disponer de coordinación durable y revalidación transaccional.
  const candidatoCerrado = (req, res) => {
    res.set('Cache-Control', 'no-store');
    return unavailable(res);
  };
  app.post('/api/pedidos/cotizaciones', write, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (typeof cotizacionCliente !== 'function') return unavailable(res);
    try {
      const { snapshot, estado, vigenteHasta } = await cotizacionCliente(req.catalogoActor, req.body);
      return res.status(201).json({ cotizacion: { ...snapshot, estado, vigenteHasta } });
    } catch (error) { return reject(res, error); }
  });
  app.post('/api/pedidos/cotizaciones/:id/aprobar', write, candidatoCerrado);
  app.get('/api/pedidos/intentos/:clave', read, candidatoCerrado);
  const run = (fn) => async (req, res) => {
    try {
      if (!repository || typeof catalog !== 'function') return unavailable(res);
      return await fn(req, res, req.catalogoActor.id);
    } catch (error) {
      if (error && error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'Conflicto' });
      if (error && error.code === 'CONFLICTO') return res.status(409).json({ error: 'Conflicto' });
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

  const cajaRead = authorize(['cajero', 'administrador']);
  const cajeroRead = authorize(['cajero']);
  const cajaReady = (req, res, next) => { res.set('Cache-Control', 'no-store'); return cajaRf09 ? next() : unavailable(res); };
  const cajaRun = (fn) => async (req, res) => {
    try { return res.json(await fn(req.catalogoActor, req)); } catch (error) { return reject(res, error); }
  };
  app.post('/api/pedidos/cajas', cajaReady, cajeroWrite, cajaRun((a, req) => cajaRf09.abrir(a, req.body)));
  app.get('/api/pedidos/cajas/actual', cajaReady, cajeroRead, cajaRun((a) => cajaRf09.actual(a)));
  app.get('/api/pedidos/cajas', cajaReady, adminRead, cajaRun((a) => cajaRf09.listar(a)));
  app.post('/api/pedidos/cajas/:id/cierre', cajaReady, cajeroWrite, cajaRun((a, req) => cajaRf09.cerrar(a, req.params.id, req.body)));
  app.get('/api/pedidos/cajas/:id/ventas', cajaReady, cajaRead, cajaRun((a, req) => cajaRf09.ventas(a, req.params.id)));
  app.get('/api/pedidos/operaciones/:clave', cajaReady, cajeroRead, cajaRun((a, req) => cajaRf09.operacion(a, req.params.clave)));
  app.post('/api/pedidos/operaciones/:clave/reconciliar', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return ventaPresencial && typeof ventaPresencial.reconciliar === 'function' ? next() : unavailable(res);
  }, cajeroWrite, async (req, res) => {
    if (!UUID.test(req.params.clave) || !exact(req.body, [])) return invalid(res);
    try { return res.json(await ventaPresencial.reconciliar(req.catalogoActor, req.params.clave)); }
    catch (error) { return reject(res, error); }
  });

  // Cotización informativa: no reserva ni confirma precio para una venta.
  app.post('/api/pedidos/ventas-presenciales/cotizacion', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return cotizacionPresencial ? next() : unavailable(res);
  }, cajeroWrite, async (req, res) => {
    try { return res.json({ cotizacion: await cotizacionPresencial(req.catalogoActor, req.body) }); }
    catch (error) { return reject(res, error); }
  });
  app.post('/api/pedidos/ventas-presenciales', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return ventaPresencial ? next() : unavailable(res);
  }, cajeroWrite, async (req, res) => {
    try { return res.json(await ventaPresencial.avanzar(req.catalogoActor, req.body)); }
    catch (error) { return reject(res, error); }
  });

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

  // Asignación/reasignación de repartidor. Solo administrador; Auth confirma
  // que la cuenta destino es un repartidor habilitado.
  app.post('/api/pedidos/:id/repartidor', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    return repartidorRf11 && orders && typeof orders.asignar === 'function' ? next() : unavailable(res);
  }, adminWrite, orderRun(async (req, res, actor) => {
    if (!UUID.test(req.params.id) || !exact(req.body, ['repartidorId', 'motivo']) ||
        typeof req.body.repartidorId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(req.body.repartidorId) ||
        !text(req.body.motivo, 500)) return invalid(res);
    const result = await orders.asignar(actor, req.params.id, req.body.repartidorId, req.body.motivo);
    return res.json({ asignacion: result });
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
