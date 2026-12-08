'use strict';

// Adaptador aislado; no constituye autorización de HTTP ni aprobación de compra.
const { descuentoCupon } = require('./reglas');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX = 18446744073709551615n;
const ident = (v) => typeof v === 'string' && /^[1-9][0-9]{0,19}$/.test(v) && BigInt(v) <= MAX;
const amount = (v) => typeof v === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(v) && BigInt(v) <= MAX;
const exact = (v, keys) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
const fail = (code) => { throw Object.assign(new Error('Operación no disponible'), { code }); };
const actorValido = (a) => a && a.rol === 'cliente' && ident(a.id);
const fechaValida = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v;

function validarSnapshot(s, actor) {
  if (!exact(s, ['id', 'clienteId', 'modalidad', 'direccion', 'metodoPago', 'cupon', 'items', 'subtotalCentavos', 'descuentoCentavos', 'tarifaCentavos', 'totalCentavos']) ||
      !UUID.test(s.id) || s.clienteId !== actor.id || !['retiro', 'domicilio'].includes(s.modalidad) ||
      !(s.modalidad === 'retiro' ? s.direccion === null : typeof s.direccion === 'string' && s.direccion.length > 0 && s.direccion.length <= 500 && s.direccion.trim() === s.direccion) ||
      s.metodoPago !== 'efectivo' || !Array.isArray(s.items) || !s.items.length || s.items.length > 100 ||
      !['subtotalCentavos', 'descuentoCentavos', 'tarifaCentavos', 'totalCentavos'].every((k) => amount(s[k]))) fail('INVARIANTE');
  let sum = 0n; const seen = new Set();
  for (const i of s.items) {
    if (!exact(i, ['productoId', 'nombre', 'cantidad', 'precioCentavos', 'subtotalCentavos']) || !ident(i.productoId) || seen.has(i.productoId) ||
        typeof i.nombre !== 'string' || !i.nombre.trim() || i.nombre.length > 150 || !Number.isInteger(i.cantidad) || i.cantidad < 1 || i.cantidad > 2147483647 ||
        !amount(i.precioCentavos) || !amount(i.subtotalCentavos) || BigInt(i.precioCentavos) * BigInt(i.cantidad) !== BigInt(i.subtotalCentavos)) fail('INVARIANTE');
    seen.add(i.productoId); sum += BigInt(i.subtotalCentavos);
  }
  let descuento = 0n;
  if (s.cupon !== null) {
    if (!exact(s.cupon, ['codigo', 'id', 'porcentaje']) || typeof s.cupon.codigo !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(s.cupon.codigo) || !ident(s.cupon.id) || !Number.isInteger(s.cupon.porcentaje) || s.cupon.porcentaje < 1 || s.cupon.porcentaje > 100) fail('INVARIANTE');
    descuento = descuentoCupon(sum, s.cupon.porcentaje);
  }
  if (sum > MAX || sum !== BigInt(s.subtotalCentavos) || descuento !== BigInt(s.descuentoCentavos) ||
      (s.modalidad === 'retiro' && s.tarifaCentavos !== '0') || sum - descuento + BigInt(s.tarifaCentavos) !== BigInt(s.totalCentavos)) fail('INVARIANTE');
}

function createCotizacionClienteStore({ pool } = {}) {
  if (!pool || typeof pool.getConnection !== 'function') throw new Error('Configuración inválida');
  return Object.freeze({
    async guardar(actor, snapshot, vigenteHasta) {
      if (!actorValido(actor)) fail('DENEGADO');
      if (!fechaValida(vigenteHasta)) fail('INVALIDO');
      validarSnapshot(snapshot, actor);
      const c = await pool.getConnection(); let phase = 'begin';
      try {
        await c.beginTransaction(); phase = 'work';
        await c.execute('INSERT INTO rf03_cotizaciones_cliente (id,cliente_id,estado,vigente_hasta,snapshot,creada_en) VALUES (?,?,\'emitida\',?,?,UTC_TIMESTAMP(6))',
          [snapshot.id, actor.id, vigenteHasta.slice(0, -1).replace('T', ' '), JSON.stringify(snapshot)]);
        phase = 'commit'; await c.commit(); phase = 'done';
        return { snapshot, estado: 'emitida', vigenteHasta };
      } catch (e) {
        if (phase === 'work') { try { await c.rollback(); phase = 'rolledback'; } catch (_) {} }
        if (phase === 'commit') e.code = 'INCIERTO';
        throw e;
      } finally { if (phase === 'done' || phase === 'rolledback') c.release(); else c.destroy(); }
    },
    async obtener(actor, id) {
      if (!actorValido(actor)) fail('DENEGADO');
      if (typeof id !== 'string' || !UUID.test(id)) fail('INVALIDO');
      const c = await pool.getConnection();
      try {
        const [rows] = await c.execute("SELECT snapshot,estado,DATE_FORMAT(vigente_hasta,'%Y-%m-%dT%H:%i:%s.%fZ') vigenteHasta FROM rf03_cotizaciones_cliente WHERE id=? AND cliente_id=?", [id, actor.id]);
        if (!rows.length) return null;
        if (rows.length !== 1 || rows[0].estado !== 'emitida' || typeof rows[0].vigenteHasta !== 'string' || !/\.\d{3}000Z$/.test(rows[0].vigenteHasta)) fail('INVARIANTE');
        let snapshot; try { snapshot = typeof rows[0].snapshot === 'string' ? JSON.parse(rows[0].snapshot) : rows[0].snapshot; } catch (_) { fail('INVARIANTE'); }
        validarSnapshot(snapshot, actor);
        const vigenteHasta = rows[0].vigenteHasta.replace(/(\.\d{3})000Z$/, '$1Z');
        if (snapshot.id !== id || !fechaValida(vigenteHasta)) fail('INVARIANTE');
        return { snapshot, estado: rows[0].estado, vigenteHasta };
      } finally { c.release(); }
    }
  });
}
module.exports = { createCotizacionClienteStore };
