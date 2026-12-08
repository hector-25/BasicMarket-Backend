'use strict';

// Candidato aislado: no conectar hasta disponer de una guardia durable de
// Pedidos y reserva protegida verificables mediante el Gateway.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const actorValido = (id) => typeof id === 'string' && /^[1-9][0-9]{0,19}$/.test(id) && BigInt(id) <= 18446744073709551615n;
function fallo(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }

function createEfectivoPresencial({ guardia, store } = {}) {
  if (!guardia || typeof guardia.verificar !== 'function' || !store ||
      ['registrar', 'consultar'].some((nombre) => typeof store[nombre] !== 'function')) throw new Error('Configuración inválida');

  async function cobrar(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).sort().join(',') !== 'cajaId,cajeroId,clave,ventaId' ||
        typeof input.clave !== 'string' || !UUID.test(input.clave) || typeof input.ventaId !== 'string' || !UUID.test(input.ventaId) ||
        typeof input.cajaId !== 'string' || !UUID.test(input.cajaId) || !actorValido(input.cajeroId)) fallo('INVALIDO');
    // La guardia debe mantenerse vigente hasta reconciliar definitivamente la
    // venta, incluso si falla este proceso o se pierde la respuesta del commit.
    const g = await guardia.verificar(input);
    if (!g || g.clave !== input.clave || g.ventaId !== input.ventaId || g.cajaId !== input.cajaId || g.cajeroId !== input.cajeroId ||
        g.cajaProtegida !== true || g.reservaProtegida !== true || g.reservaId !== input.clave ||
        g.estado !== 'cobro_retenido' ||
        typeof g.importeCentavos !== 'string' || !/^[1-9][0-9]*$/.test(g.importeCentavos) ||
        BigInt(g.importeCentavos) > BigInt(Number.MAX_SAFE_INTEGER) ||
        typeof g.efectivoRecibidoCentavos !== 'string' || !/^(0|[1-9][0-9]*)$/.test(g.efectivoRecibidoCentavos) ||
        BigInt(g.efectivoRecibidoCentavos) < BigInt(g.importeCentavos) ||
        BigInt(g.efectivoRecibidoCentavos) > BigInt(Number.MAX_SAFE_INTEGER)) fallo('INCIERTO');
    return store.registrar({ ...input, reservaId: g.reservaId, importeCentavos: g.importeCentavos });
  }
  async function consultar(clave) {
    if (typeof clave !== 'string' || !UUID.test(clave)) fallo('INVALIDO');
    return store.consultar(clave);
  }
  return Object.freeze({ cobrar, consultar });
}

module.exports = { createEfectivoPresencial };
