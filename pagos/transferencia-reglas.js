'use strict';

// Reglas puras para el futuro orquestador. No autorizan una operación por sí
// solas: pedido, reserva, comprobante y estado deben verificarse bajo guardias
// duraderas, no mediante snapshots ni relojes del proceso.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ACTOR = /^[1-9][0-9]{0,19}$/;
function fail(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }
function actorValido(actor, rol) {
  if (!actor || actor.rol !== rol || typeof actor.id !== 'string' || !ACTOR.test(actor.id) ||
      BigInt(actor.id) > 18446744073709551615n) fail('DENEGADO');
}
function exacto(body, keys) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).sort().join(',') !== keys) fail('INVALIDO');
}
function iniciar(actor, body) {
  actorValido(actor, 'cliente');
  exacto(body, 'clave,pedidoId');
  if (typeof body.clave !== 'string' || !UUID.test(body.clave) ||
      typeof body.pedidoId !== 'string' || !UUID.test(body.pedidoId)) fail('INVALIDO');
  return { pedidoId: body.pedidoId, clave: body.clave, actorId: actor.id };
}
function revisar(actor, pagoId, body) {
  actorValido(actor, 'administrador');
  exacto(body, 'decision,motivo');
  if (typeof pagoId !== 'string' || !UUID.test(pagoId) ||
      !['aprobar', 'rechazar'].includes(body.decision) || typeof body.motivo !== 'string' ||
      !body.motivo.trim() || body.motivo.length > 255 || /[\u0000-\u001f\u007f]/.test(body.motivo)) fail('INVALIDO');
  return { pagoId, actorId: actor.id, decision: body.decision, motivo: body.motivo.trim() };
}

// Esta función solo decide si un estado conocido permite intentar la transición.
// No verifica vigencia ni serializa contra expiración, cancelación o revisión.
function transicion(estado, accion) {
  if (accion === 'adjuntar' && ['pendiente_comprobante', 'rechazado'].includes(estado)) return 'pendiente_revision';
  if (accion === 'rechazar' && estado === 'pendiente_revision') return 'rechazado';
  // Aprobar exige coordinación distribuida y jamás puede decidirse aquí.
  if (accion === 'aprobar' && estado === 'pendiente_revision') fail('INCIERTO');
  fail('CONFLICTO');
}

module.exports = { iniciar, revisar, transicion };
