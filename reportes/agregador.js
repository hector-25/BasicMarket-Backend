'use strict';
const uuid = (s) => typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const amount = (s) => typeof s === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(s);
const list = (v) => { if (!Array.isArray(v) || v.length > 10000) throw Error('Fuente incompleta'); return v; };
const estadosPedido = ['pendiente_confirmacion', 'confirmado', 'en_preparacion', 'listo_retiro', 'en_reparto', 'entregado', 'cancelado'];
const estadosVenta = ['pendiente', 'incierto', 'completada'];
const unique = (items) => { if (new Set(items.map((v) => v.id)).size !== items.length) throw Error('Duplicado'); };
function createAgregador({ fuentes } = {}) {
  if (!fuentes || !['inventario', 'pedidos', 'pagos', 'lookup'].every((k) => typeof fuentes[k] === 'function')) throw Error('Configuración inválida');
  return Object.freeze({ async consultar(p) {
    const [inventario, origen, pagos] = await Promise.all([fuentes.inventario(), fuentes.pedidos(p), fuentes.pagos(p)]);
    const stock = list(inventario.items); const pedidos = list(origen.pedidos); const ventas = list(origen.ventas); const cajas = list(origen.cajas); const cobros = list(pagos.items);
    unique(stock); unique(pedidos); unique(ventas); unique(cajas); unique(cobros);
    if (stock.some((x) => typeof x.id !== 'string' || typeof x.stockBajo !== 'boolean' || !Number.isSafeInteger(x.stockMinimo) || !Number.isSafeInteger(x.disponible) || !Number.isSafeInteger(x.reservado) || x.stockMinimo < 0 || x.disponible < 0 || x.reservado < 0 || x.stockBajo !== (x.disponible <= x.stockMinimo))) throw Error('Inventario inválido');
    if (pedidos.some((x) => !uuid(x.id) || !amount(x.totalCentavos) || !estadosPedido.includes(x.estado) || !['retiro', 'domicilio'].includes(x.modalidad) || !['efectivo', 'transferencia', 'tarjeta'].includes(x.metodoPago)) || ventas.some((x) => !uuid(x.id) || !amount(x.totalCentavos) || !estadosVenta.includes(x.estado)) || cajas.some((x) => !uuid(x.id) || !['abierta', 'cerrada'].includes(x.estado))) throw Error('Origen inválido');
    const porModalidad = { retiro: 0, domicilio: 0 };
    for (const pedido of pedidos) porModalidad[pedido.modalidad]++;
    const ids = [];
    for (const pago of cobros) {
      if (!uuid(pago.id) || !amount(pago.importeCentavos) || BigInt(pago.importeCentavos) === 0n || pago.metodo !== 'efectivo' || pago.estado !== 'pagado' || !(uuid(pago.pedidoId) !== uuid(pago.ventaId)) || typeof pago.confirmadoEn !== 'string') throw Error('Pago inválido');
      ids.push(pago.pedidoId || pago.ventaId);
    }
    const distintos = [...new Set(ids)]; const lookupPedidos = new Map(); const lookupVentas = new Map();
    for (let i = 0; i < distintos.length; i += 100) {
      const lote = distintos.slice(i, i + 100); const respuesta = await fuentes.lookup(lote);
      for (const [rows, map] of [[list(respuesta.pedidos), lookupPedidos], [list(respuesta.ventas), lookupVentas]]) {
        for (const row of rows) { if (!lote.includes(row.id) || map.has(row.id) || !amount(row.totalCentavos) || typeof row.estado !== 'string') throw Error('Conciliación inválida'); map.set(row.id, row); }
      }
    }
    const usados = new Set(); let total = 0n; const conciliados = [];
    for (const pago of cobros) {
      const tipo = pago.pedidoId ? 'pedido' : 'venta'; const id = pago.pedidoId || pago.ventaId; const key = `${tipo}:${id}`;
      const origenPago = (pago.pedidoId ? lookupPedidos : lookupVentas).get(id);
      if (usados.has(key) || !origenPago || !(pago.pedidoId ? estadosPedido : estadosVenta).includes(origenPago.estado) || origenPago.totalCentavos !== pago.importeCentavos) throw Error('Conciliación desconocida');
      usados.add(key);
      const conciliacion = pago.pedidoId ? (origenPago.estado === 'cancelado' ? 'cancelado' : 'conciliado') : (origenPago.estado === 'completada' ? 'conciliado' : 'pendiente');
      if (conciliacion === 'conciliado') total += BigInt(pago.importeCentavos);
      conciliados.push({ ...pago, conciliacion });
    }
    return { resumen: { ingresosConfirmadosCentavos: total.toString(), reembolsosCentavos: null, conciliacion: conciliados.some((pago) => pago.conciliacion !== 'conciliado') ? 'pendiente' : 'conciliado' }, ventas: { items: ventas }, inventario: { items: stock }, pedidos: { porModalidad, items: pedidos }, pagos: { items: conciliados }, cajas: { items: cajas } };
  } });
}
module.exports = { createAgregador };
