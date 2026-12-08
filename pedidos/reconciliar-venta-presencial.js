'use strict';
function createReconciliarVentaPresencial({ fases, orquestador, preflight } = {}) {
  if (!fases || typeof fases.obtener !== 'function' || !orquestador || typeof orquestador.avanzar !== 'function' || typeof preflight !== 'function') throw new Error('Configuración inválida');
  return async (actor, clave) => {
    if (await preflight() !== true) throw Object.assign(new Error('No disponible'), { code: 'INCIERTO' });
    const venta = await fases.obtener(actor, clave);
    if (!venta || !venta.solicitud || typeof venta.solicitud !== 'object' || Array.isArray(venta.solicitud) || Object.hasOwn(venta.solicitud, 'clave')) throw Object.assign(new Error('No disponible'), { code: 'INCIERTO' });
    // Preparación verifica la huella y el actor antes de cualquier efecto.
    const resultado = await orquestador.avanzar(actor, { ...venta.solicitud, clave });
    if (!resultado || !resultado.venta || resultado.venta.estado !== 'completada') throw Object.assign(new Error('No disponible'), { code: 'INCIERTO' });
    return { operacion: { clave, tipo: 'venta', estado: 'completado', resultado } };
  };
}
module.exports = { createReconciliarVentaPresencial };
