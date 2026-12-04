'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function fail(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }
function actorValid(actor, roles) {
  return actor && roles.includes(actor.rol) && typeof actor.id === 'string' && /^[1-9][0-9]{0,19}$/.test(actor.id) && BigInt(actor.id) <= 18446744073709551615n;
}
function createEfectivo({ pedidos, store } = {}) {
  if (!pedidos || !store || ['retener', 'registrar', 'ver'].some((n) => typeof pedidos[n] !== 'function') ||
      ['preparar', 'confirmar', 'porPedido'].some((n) => typeof store[n] !== 'function')) throw new Error('Configuración inválida');
  const view = (p, estado = p.estado) => ({ id: p.id, pedidoId: p.pedidoId, metodo: 'efectivo', estado, importeCentavos: p.importeCentavos });
  async function cobrar(actor, body) {
    if (!actorValid(actor, ['administrador'])) fail('DENEGADO');
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'clave,pedidoId' ||
        typeof body.clave !== 'string' || !UUID.test(body.clave) || typeof body.pedidoId !== 'string' || !UUID.test(body.pedidoId)) fail('INVALIDO');
    // Retener debe serializar contra cancelación y proteger la reserva real en
    // Catálogo. Un timeout no justifica intentar con otra clave.
    const held = await pedidos.retener(actor, body.pedidoId, body.clave);
    // `incierto` sigue siendo una barrera vigente: el mismo administrador y la
    // misma clave pueden reconciliarla; otra clave queda en conflicto.
    if (!held || !['retenido', 'incierto', 'pagado'].includes(held.estado) || typeof held.totalCentavos !== 'string' ||
        !/^[1-9][0-9]*$/.test(held.totalCentavos) || BigInt(held.totalCentavos) > BigInt(Number.MAX_SAFE_INTEGER)) fail('INCIERTO');
    const amount = Number(held.totalCentavos);
    const intent = await store.preparar({ clave: body.clave, pedidoId: body.pedidoId, actorId: actor.id,
      metodo: 'efectivo', importeCentavos: amount, motivo: 'efectivo_recibido' });
    const paid = await store.confirmar({ id: intent.id, actorId: actor.id, motivo: 'efectivo_recibido' });
    if (!paid || paid.estado !== 'pagado') fail('INCIERTO');
    const sync = await pedidos.registrar(actor, body.pedidoId, body.clave);
    if (!sync || sync.estado !== 'pagado') fail('INCIERTO');
    return view({ id: intent.id, pedidoId: body.pedidoId, estado: 'pagado', importeCentavos: amount });
  }
  async function consultar(actor, pedidoId) {
    if (!actorValid(actor, ['administrador', 'cliente'])) fail('DENEGADO');
    if (typeof pedidoId !== 'string' || !UUID.test(pedidoId)) fail('INVALIDO');
    // La propiedad y existencia se comprueban antes de consultar Pagos.
    const order = await pedidos.ver(actor, pedidoId);
    if (!order || order.id !== pedidoId || (actor.rol === 'cliente' && order.clienteId !== actor.id)) fail('DENEGADO');
    if (order.metodoPago !== 'efectivo' || typeof order.totalCentavos !== 'string' || !/^[1-9][0-9]*$/.test(order.totalCentavos) ||
        BigInt(order.totalCentavos) > BigInt(Number.MAX_SAFE_INTEGER)) fail('INCIERTO');
    const payment = await store.porPedido(pedidoId);
    if (!payment) {
      if (order.cobroEstado !== null || order.cobroIntentoId !== null || order.cobroActorId !== null) fail('INCIERTO');
      return null;
    }
    if (payment.pedidoId !== pedidoId || payment.metodo !== 'efectivo' || !Number.isSafeInteger(payment.importeCentavos) ||
        payment.importeCentavos <= 0 || !UUID.test(payment.id)) fail('INCIERTO');
    if (String(payment.importeCentavos) !== order.totalCentavos || payment.clave !== order.cobroIntentoId ||
        payment.actorId !== order.cobroActorId || !['retenido', 'incierto', 'pagado'].includes(order.cobroEstado)) fail('INCIERTO');
    if (payment.estado === 'pagado' && order.cobroEstado !== 'pagado') return view(payment, 'incierto');
    if (!['preparado', 'pagado'].includes(payment.estado)) fail('INCIERTO');
    return view(payment);
  }
  return Object.freeze({ cobrar, consultar });
}
module.exports = { createEfectivo };
