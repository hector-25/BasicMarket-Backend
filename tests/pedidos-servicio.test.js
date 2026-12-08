'use strict';

const { createOrderService } = require('../pedidos/servicio');

const orderId = '11111111-1111-4111-8111-111111111111';
const reservaId = '22222222-2222-4222-8222-222222222222';
const actor = { id: '9', rol: 'cliente' };
const input = { clave: '33333333-3333-4333-8333-333333333333', modalidad: 'domicilio',
  direccion: 'Calle 1', metodoPago: 'efectivo', cupon: null };

const TARGET = { confirmar: 'confirmado', preparar: 'en_preparacion', listo: 'listo_retiro',
  reparto: 'en_reparto', entregar: 'entregado', cancelar: 'cancelado' };

function setup(options = {}) {
  const state = {
    order: {
      id: orderId, clienteId: '9', estado: options.estado || 'pendiente_confirmacion',
      modalidad: options.modalidad || 'domicilio', metodoPago: 'efectivo', direccion: 'Calle 1',
      subtotalCentavos: '320', descuentoCentavos: '0', tarifaCentavos: '150', totalCentavos: '470',
      creadoEn: '2026-01-01T00:00:00.000000Z',
      items: [{ productoId: '1', nombre: 'Arroz', cantidad: 2, precioCentavos: '160' }],
      reserva: { reservaId, estado: options.intent || 'preparado' }, historial: []
    }
  };
  const core = {
    prepare: jest.fn(async () => ({ pedidoId: orderId, repetido: !!options.repetido, estado: 'pendiente_reconciliacion' })),
    readOrder: jest.fn(async () => structuredClone(state.order)),
    setIntent: jest.fn(async (id, from, to) => {
      if (!state.order.reserva || state.order.reserva.reservaId !== id) return false;
      if (!from.includes(state.order.reserva.estado) && state.order.reserva.estado !== to) return false;
      state.order.reserva.estado = to; return true;
    }),
    transition: jest.fn(async (who, id, action) => {
      state.order.estado = TARGET[action];
      return { estado: TARGET[action], repetido: false, reserva: { ...state.order.reserva } };
    }),
    markUncertain: jest.fn(async () => { state.order.reserva.estado = 'incierto'; return true; }),
    note: jest.fn(async () => {}),
    preview: jest.fn(async () => ({ items: [{ productoId: '1', cantidad: 2 }], subtotalCentavos: options.subtotal || '10' })),
    coupon: jest.fn(async (codigo) => codigo === 'PROMO' ? (options.coupon || { id: '7', porcentaje: 5 }) : null),
    couponUsed: jest.fn(async () => !!options.used)
  };
  const reservas = {
    crear: jest.fn(async () => options.crear || { kind: 'ok', reserva: { id: reservaId, estado: 'reservada',
      items: [{ productoId: '1', cantidad: 2, precio: '1.60' }] } }),
    confirmar: jest.fn(async () => options.confirmar || { kind: 'ok', reserva: { id: reservaId, estado: 'confirmada' } }),
    liberar: jest.fn(async () => options.liberar || { kind: 'ok', reserva: { id: reservaId, estado: 'liberada' } }),
    consumir: jest.fn(async () => options.consumir || { kind: 'ok', reserva: { id: reservaId, estado: 'consumida' } }),
    consultar: jest.fn(async () => options.consultar || { kind: 'ok', reserva: { id: reservaId, estado: 'liberada' } })
  };
  return { service: createOrderService({ core, reservas, finalizarCarrito: options.finalizarCarrito || null }), state, core, reservas };
}

const reservaConfirmada = { id: reservaId, estado: 'confirmada',
  items: [{ productoId: '1', cantidad: 2, precio: '1.60' }] };

test('candidato finaliza compra solo con reserva confirmada obtenida de Catálogo', async () => {
  const finalizar = jest.fn(async () => ({ repetido: false }));
  const f = setup({ finalizarCarrito: finalizar, crear: { kind: 'ok', reserva: reservaConfirmada } });
  await f.service.comprar(actor, input);
  expect(finalizar).toHaveBeenCalledWith({ clienteId: '9', pedidoId: orderId, reserva: reservaConfirmada });
  expect(f.state.order.reserva.estado).toBe('confirmado');
});

test('candidato no inventa confirmación al crear una reserva pendiente', async () => {
  const finalizar = jest.fn(); const f = setup({ finalizarCarrito: finalizar });
  await f.service.comprar(actor, input);
  expect(finalizar).not.toHaveBeenCalled();
  expect(f.state.order.reserva.estado).toBe('reservado');
});

test('candidato conserva incertidumbre ante rechazo que puede competir con otro intento', async () => {
  const finalizar = jest.fn();
  const f = setup({ finalizarCarrito: finalizar, crear: { kind: 'conflict', code: 'STOCK' } });
  const result = await f.service.comprar(actor, input);
  expect(result.uncertain).toBe(true);
  expect(f.state.order.reserva.estado).toBe('incierto');
  expect(f.core.transition).not.toHaveBeenCalled();
  expect(finalizar).not.toHaveBeenCalled();
});

test('rechazo terminal candidato tampoco libera ni finaliza mientras falte coordinación', async () => {
  const finalizar = jest.fn();
  const f = setup({ finalizarCarrito: finalizar, crear: { kind: 'terminal', code: 'STOCK' } });
  const result = await f.service.comprar(actor, input);
  expect(result.uncertain).toBe(true);
  expect(f.state.order.reserva.estado).toBe('incierto');
  expect(f.core.transition).not.toHaveBeenCalled();
  expect(finalizar).not.toHaveBeenCalled();
});

test('reintento y reconciliación consultan Catálogo antes de finalizar', async () => {
  const finalizar = jest.fn(async () => ({ repetido: true }));
  const f = setup({ finalizarCarrito: finalizar, repetido: true, intent: 'confirmado',
    consultar: { kind: 'ok', reserva: reservaConfirmada } });
  await f.service.comprar(actor, input);
  await f.service.reconciliar({ id: '2', rol: 'administrador' }, orderId, 'revision');
  expect(f.reservas.consultar).toHaveBeenCalledTimes(2);
  expect(finalizar).toHaveBeenCalledTimes(2);
});

test('fallo o evidencia inconsistente no autoriza limpieza y exige reconciliación', async () => {
  const finalizar = jest.fn(async () => { throw new Error('commit incierto'); });
  const f = setup({ finalizarCarrito: finalizar, repetido: true, intent: 'confirmado',
    consultar: { kind: 'ok', reserva: reservaConfirmada } });
  await expect(f.service.comprar(actor, input)).rejects.toMatchObject({ code: 'INCIERTO' });
  f.reservas.consultar.mockResolvedValue({ kind: 'unknown' });
  await expect(f.service.reconciliar({ id: '2', rol: 'administrador' }, orderId, 'revision')).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(finalizar).toHaveBeenCalledTimes(1);
});

test('compra en efectivo reserva con identidad del cliente y motivo determinista', async () => {
  const f = setup();
  const result = await f.service.comprar(actor, input);
  expect(result.repetido).toBe(false);
  expect(result.uncertain).toBe(false);
  expect(f.reservas.crear).toHaveBeenCalledWith({
    id: reservaId, actorId: '9', motivo: `pedido:${orderId}`, metodo: 'efectivo',
    items: [{ productoId: '1', cantidad: 2 }]
  });
  expect(f.state.order.reserva.estado).toBe('reservado');
});

test('precio distinto al snapshot libera y cancela sin cobrar ni confirmar', async () => {
  const f = setup({ crear: { kind: 'ok', reserva: { id: reservaId, estado: 'reservada',
    items: [{ productoId: '1', cantidad: 2, precio: '1.70' }] } } });
  await expect(f.service.comprar(actor, input)).rejects.toMatchObject({ code: 'PRECIO' });
  expect(f.reservas.liberar).toHaveBeenCalled();
  expect(f.state.order.estado).toBe('cancelado');
});

test('una reserva con producto duplicado no sustituye otra línea del pedido', async () => {
  const f = setup({ crear: { kind: 'ok', reserva: { id: reservaId, estado: 'reservada',
    items: [{ productoId: '1', cantidad: 2, precio: '1.60' },
      { productoId: '1', cantidad: 2, precio: '1.60' }] } } });
  f.state.order.items.push({ productoId: '2', nombre: 'Aceite', cantidad: 1, precioCentavos: '200' });
  await expect(f.service.comprar(actor, input)).rejects.toMatchObject({ code: 'PRECIO' });
  expect(f.state.order.estado).toBe('cancelado');
  expect(f.reservas.liberar).toHaveBeenCalledTimes(1);
  expect(f.core.setIntent).not.toHaveBeenCalledWith(reservaId, expect.anything(), 'reservado');
});

test('stock insuficiente rechaza y cancela el pedido preparado', async () => {
  const f = setup({ crear: { kind: 'conflict', code: 'STOCK' } });
  await expect(f.service.comprar(actor, input)).rejects.toMatchObject({ code: 'STOCK' });
  expect(f.state.order.estado).toBe('cancelado');
  expect(f.state.order.reserva.estado).toBe('rechazado');
  expect(f.reservas.confirmar).not.toHaveBeenCalled();
});

test('resultado incierto se conserva recuperable y no se presenta como éxito', async () => {
  const f = setup({ crear: { kind: 'unknown' } });
  const result = await f.service.comprar(actor, input);
  expect(result.uncertain).toBe(true);
  expect(f.state.order.reserva.estado).toBe('incierto');
  expect(f.reservas.confirmar).not.toHaveBeenCalled();
});

test('método distinto de efectivo permanece cerrado', async () => {
  const f = setup();
  await expect(f.service.comprar(actor, { ...input, metodoPago: 'tarjeta' })).rejects.toMatchObject({ code: 'METODO' });
  expect(f.core.prepare).not.toHaveBeenCalled();
});

test('cancelación autorizada libera la reserva y reporta pendientes', async () => {
  const f = setup({ intent: 'reservado' });
  const result = await f.service.avanzar(actor, orderId, 'cancelar', 'cancelacion_cliente');
  expect(result.order.estado).toBe('cancelado');
  expect(result.releasePending).toBe(false);
  expect(f.reservas.liberar).toHaveBeenCalledWith(reservaId, { actorId: '9', motivo: 'cancelacion' });
  expect(f.state.order.reserva.estado).toBe('liberado');
});

test('si liberar falla la cancelación queda pendiente, no se declara liberada', async () => {
  const f = setup({ intent: 'reservado', liberar: { kind: 'unknown' } });
  const result = await f.service.avanzar(actor, orderId, 'cancelar', 'cancelacion_cliente');
  expect(result.releasePending).toBe(true);
  expect(f.state.order.reserva.estado).toBe('liberacion_pendiente');
});

test('confirmar efectivo exige reserva y confirma antes de cambiar el pedido', async () => {
  const f = setup({ intent: 'reservado' });
  const result = await f.service.avanzar({ id: '5', rol: 'cajero' }, orderId, 'confirmar', 'recibido');
  expect(f.reservas.confirmar).toHaveBeenCalledWith(reservaId, { actorId: '5', motivo: 'recibido' });
  expect(result.order.estado).toBe('confirmado');
  expect(f.state.order.reserva.estado).toBe('confirmado');
});

test('confirmaciones concurrentes no compensan una transición que otra solicitud completó', async () => {
  const f = setup({ intent: 'reservado' });
  let transitions = 0;
  f.core.transition.mockImplementation(async () => {
    transitions += 1;
    if (transitions === 1) {
      f.state.order.estado = 'confirmado';
      return { estado: 'confirmado', repetido: false, reserva: { ...f.state.order.reserva } };
    }
    throw Object.assign(new Error('transición concurrente'), { code: 'TRANSICION' });
  });
  const results = await Promise.allSettled([
    f.service.avanzar({ id: '2', rol: 'administrador' }, orderId, 'confirmar', 'recibido'),
    f.service.avanzar({ id: '2', rol: 'administrador' }, orderId, 'confirmar', 'recibido')
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'rejected')[0].reason.code).toBe('INCIERTO');
  expect(f.reservas.liberar).not.toHaveBeenCalled();
  expect(f.state.order.reserva.estado).toBe('confirmado');
});

test('commit incierto de confirmación conserva la reserva para reconciliación', async () => {
  const f = setup({ intent: 'reservado' });
  f.core.transition.mockRejectedValue(Object.assign(new Error('commit'), { code: 'COMMIT_UNKNOWN' }));
  await expect(f.service.avanzar({ id: '2', rol: 'administrador' }, orderId, 'confirmar', 'recibido'))
    .rejects.toMatchObject({ code: 'INCIERTO' });
  expect(f.reservas.liberar).not.toHaveBeenCalled();
  expect(f.state.order.reserva.estado).toBe('reservado');
});

test('la respuesta de Catálogo debe confirmar la reserva correcta', async () => {
  const f = setup({ intent: 'reservado', confirmar: { kind: 'ok', reserva: { id: reservaId, estado: 'liberada' } } });
  await expect(f.service.avanzar({ id: '2', rol: 'administrador' }, orderId, 'confirmar', 'recibido'))
    .rejects.toMatchObject({ code: 'INCIERTO' });
  expect(f.core.transition).not.toHaveBeenCalled();
  expect(f.reservas.liberar).not.toHaveBeenCalled();
});

test('reconciliación no confirma localmente una respuesta incierta', async () => {
  const f = setup({ estado: 'confirmado', intent: 'reservado', confirmar: { kind: 'unknown' } });
  const result = await f.service.reconciliar({ id: '2', rol: 'administrador' }, orderId, 'reconciliacion');
  expect(result.accion).toBe('confirmacion_pendiente');
  expect(f.state.order.reserva.estado).toBe('reservado');
});

test('una discrepancia no libera si no se pudo cancelar bajo la barrera', async () => {
  const f = setup({ crear: { kind: 'ok', reserva: { id: reservaId, estado: 'reservada',
    items: [{ productoId: '1', cantidad: 2, precio: '1.70' }] } } });
  f.core.transition.mockRejectedValue(Object.assign(new Error('barrera'), { code: 'CONFLICTO' }));
  await expect(f.service.comprar(actor, input)).rejects.toMatchObject({ code: 'CONFLICTO' });
  expect(f.reservas.liberar).not.toHaveBeenCalled();
});

test('reconciliación no libera si el snapshot cancelado ya no coincide con la lectura durable', async () => {
  const f = setup({ estado: 'cancelado', intent: 'confirmado' });
  const snapshot = structuredClone(f.state.order);
  f.core.readOrder.mockResolvedValueOnce(snapshot).mockImplementation(async () => ({ ...snapshot, estado: 'confirmado' }));
  await expect(f.service.reconciliar({ id: '2', rol: 'administrador' }, orderId, 'reconciliacion'))
    .rejects.toMatchObject({ code: 'INCIERTO' });
  expect(f.reservas.liberar).not.toHaveBeenCalled();
});

test('no se prepara sin reserva confirmada', async () => {
  const f = setup({ estado: 'confirmado', intent: 'reservado' });
  await expect(f.service.avanzar({ id: '5', rol: 'cajero' }, orderId, 'preparar', 'preparar'))
    .rejects.toMatchObject({ code: 'RESERVA' });
  expect(f.core.transition).not.toHaveBeenCalled();
});

test('entregar consume la reserva; un fallo se registra como pendiente', async () => {
  const ok = setup({ estado: 'en_reparto', intent: 'confirmado' });
  const result = await ok.service.avanzar({ id: '2', rol: 'administrador' }, orderId, 'entregar', 'entrega');
  expect(result.order.estado).toBe('entregado');
  expect(ok.state.order.reserva.estado).toBe('consumido');
  const fallo = setup({ estado: 'en_reparto', intent: 'confirmado', consumir: { kind: 'unknown' } });
  const pending = await fallo.service.avanzar({ id: '2', rol: 'administrador' }, orderId, 'entregar', 'entrega');
  expect(pending.consumePending).toBe(true);
  expect(fallo.core.note).toHaveBeenCalledWith(orderId, '2', 'consumo_pendiente', 'resultado_no_verificado');
});

test('reconciliar un intento incierto reintenta la reserva idempotente', async () => {
  const f = setup({ intent: 'incierto' });
  const result = await f.service.reconciliar({ id: '2', rol: 'administrador' }, orderId, 'reconciliacion');
  expect(result.accion).toBe('reservar');
  expect(f.reservas.crear).toHaveBeenCalledTimes(1);
  expect(f.state.order.reserva.estado).toBe('reservado');
});

test('reconciliar un pedido cancelado libera en lugar de reservar', async () => {
  const f = setup({ estado: 'cancelado', intent: 'reservado' });
  const result = await f.service.reconciliar({ id: '2', rol: 'administrador' }, orderId, 'reconciliacion');
  expect(result.accion).toBe('liberar');
  expect(f.reservas.crear).not.toHaveBeenCalled();
  expect(f.state.order.reserva.estado).toBe('liberado');
});

test('cupón porcentual redondea medio centavo hacia arriba', async () => {
  const f = setup({ subtotal: '10', coupon: { id: '7', porcentaje: 5 } });
  const preview = await f.service.cupon(actor, 'PROMO');
  expect(preview.descuentoCentavos).toBe('1');
  expect(preview.totalCentavos).toBe('9');
  await expect(f.service.cupon(actor, 'OTRO')).rejects.toMatchObject({ code: 'CUPON' });
  const used = setup({ used: true });
  await expect(used.service.cupon(actor, 'PROMO')).rejects.toMatchObject({ code: 'CUPON' });
});
