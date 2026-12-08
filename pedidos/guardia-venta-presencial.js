'use strict';
const { idValid } = require('../catalogo/app');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const uncertain = () => { throw Object.assign(new Error('Resultado por confirmar'), { code: 'INCIERTO' }); };
const amount = (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(v) && BigInt(v) <= BigInt(Number.MAX_SAFE_INTEGER);
// La consulta autenticada a Catálogo comprueba la protección y sus guardias;
// el preflight local no sustituye la revisión humana de los triggers.
function createGuardiaVentaPresencial({ store, catalogo, preflight = async () => false } = {}) {
  if (!store || typeof store.obtenerGuardia !== 'function' || !catalogo || typeof catalogo.consultar !== 'function' || typeof preflight !== 'function') throw new Error('Configuración inválida');
  return async (clave) => {
    if (typeof clave !== 'string' || !UUID.test(clave)) uncertain();
    if (await preflight() !== true) uncertain();
    const row = await store.obtenerGuardia(clave);
    if (!row || row.clave !== clave || !UUID.test(row.ventaId) || !UUID.test(row.cajaId) || !idValid(row.cajeroId) ||
        row.reservaId !== clave || row.estado !== 'cobro_retenido' || row.cajaProtegida !== true ||
        !amount(row.importeCentavos) || BigInt(row.importeCentavos) === 0n || !amount(row.efectivoRecibidoCentavos) ||
        BigInt(row.efectivoRecibidoCentavos) < BigInt(row.importeCentavos)) uncertain();
    const check = await catalogo.consultar(clave);
    if (!check || check.kind !== 'ok' || !check.reserva || check.reserva.id !== clave || check.reserva.estado !== 'reservada' || check.reserva.protegida !== true) uncertain();
    return { clave, ventaId: row.ventaId, cajaId: row.cajaId, cajeroId: row.cajeroId, importeCentavos: row.importeCentavos,
      efectivoRecibidoCentavos: row.efectivoRecibidoCentavos, reservaId: clave, cajaProtegida: true, reservaProtegida: true, estado: 'cobro_retenido' };
  };
}
module.exports = { createGuardiaVentaPresencial };
