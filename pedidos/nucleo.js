'use strict';

const crypto = require('crypto');
const { centavos, descuentoCupon } = require('./reglas');
const { exigirCarritoLibre, adquirirCompra } = require('./compra-carrito-bloqueo');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID = /^[1-9][0-9]{0,19}$/;
const MAX = 18446744073709551615n;
const ROLES = Object.freeze(['cliente', 'administrador', 'cajero', 'repartidor']);
const INTENT_STATES = Object.freeze(['preparado', 'incierto', 'reservado', 'confirmado', 'liberado', 'liberacion_pendiente', 'consumido', 'rechazado']);
// Transiciones autorizadas. No se inventan estados ni actores: las acciones
// ausentes de esta tabla permanecen cerradas.
const ACTIONS = Object.freeze({
  confirmar: { to: 'confirmado', from: ['pendiente_confirmacion'], roles: ['administrador', 'cajero'] },
  preparar: { to: 'en_preparacion', from: ['confirmado'], roles: ['administrador', 'cajero'] },
  listo: { to: 'listo_retiro', from: ['en_preparacion'], roles: ['administrador', 'cajero'], modalidad: 'retiro' },
  reparto: { to: 'en_reparto', from: ['en_preparacion'], roles: ['administrador', 'repartidor'], modalidad: 'domicilio' },
  entregar: { to: 'entregado', from: ['listo_retiro', 'en_reparto'], roles: ['administrador', 'cajero', 'repartidor'] },
  cancelar: { to: 'cancelado', from: ['pendiente_confirmacion', 'confirmado'], roles: ['administrador', 'cliente'] }
});
const ORDER_COLUMNS = `id,CAST(cliente_id AS CHAR) clienteId,modalidad,direccion,metodo_pago metodoPago,estado,
 CAST(subtotal_centavos AS CHAR) subtotalCentavos,CAST(descuento_centavos AS CHAR) descuentoCentavos,
 CAST(tarifa_centavos AS CHAR) tarifaCentavos,CAST(total_centavos AS CHAR) totalCentavos,
 DATE_FORMAT(creado_en,'%Y-%m-%dT%H:%i:%s.%fZ') creadoEn`;
const COBRO_COLUMNS = 'cobro_intento_id cobroIntentoId,cobro_estado cobroEstado';
const REPARTIDOR_COLUMNS = 'CAST(repartidor_id AS CHAR) repartidorId';
const ITEM_COLUMNS = `CAST(producto_id AS CHAR) productoId,nombre,cantidad,CAST(precio_centavos AS CHAR) precioCentavos`;
const INTENT_COLUMNS = 'reserva_id reservaId,estado';
const fail = (code) => { const e = new Error('Operación no disponible'); e.code = code; throw e; };
const one = (rows) => Array.isArray(rows) && rows.length === 1 ? rows[0] : fail('INVARIANTE');

// Este núcleo es interno y NO está conectado a HTTP. El adaptador llamador debe
// obtener actor de Auth y productos de Catálogo; nunca pasar datos del navegador
// como snapshots ni hacer invocaciones directas desde una ruta pública.
function createOrderCore({ pool, catalog, uuid = crypto.randomUUID, barreraCobro = false, repartidores = false, bloqueoCarrito = false } = {}) {
  if (!pool || typeof pool.getConnection !== 'function' || typeof catalog !== 'function' || typeof uuid !== 'function') throw new Error('Configuración inválida');
  if (typeof barreraCobro !== 'boolean' || typeof repartidores !== 'boolean' || typeof bloqueoCarrito !== 'boolean') throw new Error('Configuración inválida');
  // Las columnas de cobro solo existen cuando la barrera está habilitada y la
  // migración 008 fue aplicada. Con el flag apagado no se seleccionan.
  const orderColumns = [ORDER_COLUMNS, barreraCobro ? COBRO_COLUMNS : null,
    repartidores ? REPARTIDOR_COLUMNS : null].filter(Boolean).join(',');
  async function tx(work) {
    const conn = await pool.getConnection(); let phase = 'begin';
    try {
      // La consulta del rango del carrito bajo lock necesita next-key locks,
      // también cuando el servidor está configurado en READ COMMITTED.
      await conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ', []);
      await conn.beginTransaction(); phase = 'work';
      const result = await work(conn);
      phase = 'commit'; await conn.commit(); phase = 'done';
      return result;
    } catch (error) {
      if (phase === 'work') {
        try { await conn.rollback(); phase = 'rolledback'; } catch (_) { /* conexión incierta */ }
      }
      if (phase === 'commit') error.code = 'COMMIT_UNKNOWN';
      throw error;
    } finally {
      if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy();
    }
  }
  async function query(conn, sql, args) { const [rows] = await conn.execute(sql, args); return rows; }
  function canonical(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).sort().join(',') !== 'clave,cupon,direccion,metodoPago,modalidad' ||
        typeof input.clave !== 'string' || !UUID.test(input.clave) ||
        !['retiro', 'domicilio'].includes(input.modalidad) ||
        !['tarjeta', 'transferencia', 'efectivo'].includes(input.metodoPago) ||
        !(input.cupon === null || (typeof input.cupon === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(input.cupon))) ||
        !(input.modalidad === 'retiro' ? input.direccion === null :
          typeof input.direccion === 'string' && input.direccion === input.direccion.trim() && input.direccion.length > 0 && input.direccion.length <= 500)) fail('INVALIDO');
    const payload = JSON.stringify({ version: 1, modalidad: input.modalidad, direccion: input.direccion,
      metodoPago: input.metodoPago, cupon: input.cupon });
    return crypto.createHash('sha256').update(payload, 'utf8').digest();
  }
  function bounded(value) { if (value < 0n || value > MAX) fail('IMPORTE'); return value.toString(); }
  function amount(value) {
    if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value)) fail('INVARIANTE');
    return BigInt(value);
  }
  function validActor(actor) {
    if (!actor || actor.rol !== 'cliente' || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
  }
  function validAnyActor(actor) {
    if (!actor || !ROLES.includes(actor.rol) || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
  }
  function validMotivo(motivo) {
    if (typeof motivo !== 'string' || !motivo.trim() || motivo !== motivo.trim() || motivo.length > 500) fail('INVALIDO');
  }
  function replay(rows, hash) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const prior = one(rows);
    if (!Buffer.isBuffer(prior.solicitud_hash) || prior.solicitud_hash.length !== hash.length || !crypto.timingSafeEqual(prior.solicitud_hash, hash)) fail('CONFLICTO');
    return { pedidoId: prior.id, repetido: true, estado: 'pendiente_reconciliacion' };
  }
  return Object.freeze({
    async obtenerConfiguracion(actor) {
      if (!actor || actor.rol !== 'administrador' || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
      return tx(async (conn) => {
        const row = one(await query(conn, 'SELECT nombre_comercial nombreComercial,direccion,telefono,horarios,CAST(tarifa_domicilio_centavos AS CHAR) tarifaCentavos FROM configuracion_pedidos WHERE id=1', []));
        const campos = [row.nombreComercial, row.direccion, row.telefono, row.horarios];
        if (!campos.every((v) => v === null) && !campos.every((v) => typeof v === 'string')) fail('INVARIANTE');
        bounded(amount(row.tarifaCentavos));
        return row;
      });
    },
    async guardarConfiguracion(actor, input) {
      if (!actor || actor.rol !== 'administrador' || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
      const keys = ['nombreComercial', 'direccion', 'telefono', 'horarios', 'tarifaCentavos', 'motivo'];
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== keys.length || !keys.every((k) => Object.hasOwn(input, k))) fail('INVALIDO');
      const limits = { nombreComercial: 150, direccion: 500, telefono: 40, horarios: 500, motivo: 500 };
      if (Object.entries(limits).some(([k, max]) => typeof input[k] !== 'string' || !input[k].trim() || input[k] !== input[k].trim() || input[k].length > max) ||
          typeof input.tarifaCentavos !== 'string' || input.tarifaCentavos.length > 20 || !/^(0|[1-9][0-9]*)$/.test(input.tarifaCentavos) || BigInt(input.tarifaCentavos) > MAX) fail('INVALIDO');
      return tx(async (conn) => {
        const before = one(await query(conn, 'SELECT nombre_comercial nombreComercial,direccion,telefono,horarios,CAST(tarifa_domicilio_centavos AS CHAR) tarifaCentavos FROM configuracion_pedidos WHERE id=1 FOR UPDATE', []));
        bounded(amount(before.tarifaCentavos));
        const after = { nombreComercial: input.nombreComercial, direccion: input.direccion, telefono: input.telefono, horarios: input.horarios, tarifaCentavos: input.tarifaCentavos };
        const [updated] = await conn.execute('UPDATE configuracion_pedidos SET nombre_comercial=?,direccion=?,telefono=?,horarios=?,tarifa_domicilio_centavos=? WHERE id=1', [after.nombreComercial, after.direccion, after.telefono, after.horarios, after.tarifaCentavos]);
        if (!updated || updated.affectedRows !== 1) fail('INVARIANTE');
        await conn.execute('INSERT INTO auditoria_configuracion_pedidos (actor_id,tarifa_anterior,tarifa_nueva,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [actor.id, before.tarifaCentavos, after.tarifaCentavos, input.motivo]);
        await conn.execute('INSERT INTO auditoria_configuracion_tienda (actor_id,anterior,nueva,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [actor.id, JSON.stringify(before), JSON.stringify(after), input.motivo]);
        return after;
      });
    },
    // Solo candidato interno para una revisión: la vigencia real corresponde a
    // Catálogo. Un éxito aquí NO prueba que la reserva siga viva allí.
    async retenerTransferencia(actor, orderId, intentoId) {
      if (!barreraCobro) fail('NO_DISPONIBLE');
      validActor(actor);
      if (typeof orderId !== 'string' || !UUID.test(orderId) || typeof intentoId !== 'string' || !UUID.test(intentoId)) fail('INVALIDO');
      return tx(async (conn) => {
        const rows = await query(conn, 'SELECT estado,metodo_pago metodoPago,CAST(cliente_id AS CHAR) clienteId,CAST(total_centavos AS CHAR) totalCentavos,cobro_intento_id intentoId,cobro_estado cobroEstado,CAST(cobro_actor_id AS CHAR) cobroActorId FROM pedidos WHERE id=? FOR UPDATE', [orderId]);
        if (!rows.length) fail('NO_EXISTE');
        const order = one(rows);
        if (order.clienteId !== actor.id) fail('DENEGADO');
        if (order.metodoPago !== 'transferencia' || !['pendiente_confirmacion', 'confirmado'].includes(order.estado)) fail('TRANSICION');
        if (typeof order.totalCentavos !== 'string' || !/^[1-9][0-9]*$/.test(order.totalCentavos) || BigInt(order.totalCentavos) > BigInt(Number.MAX_SAFE_INTEGER)) fail('IMPORTE');
        const reservation = one(await query(conn, 'SELECT reserva_id reservaId,estado FROM intentos_reserva WHERE pedido_id=? FOR UPDATE', [orderId]));
        if (reservation.estado !== 'reservado' || typeof reservation.reservaId !== 'string' || !UUID.test(reservation.reservaId)) fail('RESERVA');
        if (order.intentoId !== null) {
          if (order.intentoId !== intentoId || order.cobroActorId !== actor.id || !['retenido', 'incierto'].includes(order.cobroEstado)) fail('CONFLICTO');
          return { pedidoId: orderId, clienteId: actor.id, clave: intentoId, reservaId: reservation.reservaId, totalCentavos: order.totalCentavos, estado: order.cobroEstado, repetido: true };
        }
        if (order.cobroEstado !== null || order.cobroActorId !== null) fail('INVARIANTE');
        const [updated] = await conn.execute("UPDATE pedidos SET cobro_intento_id=?,cobro_estado='retenido',cobro_actor_id=? WHERE id=? AND cobro_intento_id IS NULL", [intentoId, actor.id, orderId]);
        if (!updated || updated.affectedRows !== 1) fail('INVARIANTE');
        await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [orderId, actor.id, 'cobro_retenido', 'revision_transferencia']);
        return { pedidoId: orderId, clienteId: actor.id, clave: intentoId, reservaId: reservation.reservaId, totalCentavos: order.totalCentavos, estado: 'retenido', repetido: false };
      });
    },
    async readPaymentInfo(orderId) {
      if (!barreraCobro) fail('NO_DISPONIBLE');
      if (typeof orderId !== 'string' || !UUID.test(orderId)) fail('INVALIDO');
      const [rows] = await pool.execute('SELECT id,CAST(cliente_id AS CHAR) clienteId,metodo_pago metodoPago,CAST(total_centavos AS CHAR) totalCentavos,cobro_estado cobroEstado,cobro_intento_id cobroIntentoId,CAST(cobro_actor_id AS CHAR) cobroActorId FROM pedidos WHERE id=?', [orderId]);
      if (!rows.length) return null;
      return one(rows);
    },
    // API interna de núcleo, no expuesta por HTTP ni conectada a pagos. Mantener
    // la misma configuración en todas las instancias; nunca desactivar con
    // barreras existentes. El mismo lock de pedidos serializa las transiciones.
    async barreraPago(actor, orderId, intentoId, accion, motivo) {
      if (!barreraCobro) fail('NO_DISPONIBLE');
      if (!actor || actor.rol !== 'administrador' || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
      if (typeof orderId !== 'string' || !UUID.test(orderId) || typeof intentoId !== 'string' || !UUID.test(intentoId) ||
          !['adquirir', 'consultar', 'incierto', 'registrar'].includes(accion)) fail('INVALIDO');
      validMotivo(motivo);
      return tx(async (conn) => {
        const rows = await query(conn, 'SELECT estado,metodo_pago metodoPago,CAST(total_centavos AS CHAR) totalCentavos,cobro_intento_id intentoId,cobro_estado cobroEstado,CAST(cobro_actor_id AS CHAR) cobroActorId FROM pedidos WHERE id=? FOR UPDATE', [orderId]);
        if (!rows.length) fail('NO_EXISTE');
        const order = one(rows);
        if (accion === 'adquirir' && order.intentoId === null) {
          if (!['pendiente_confirmacion', 'confirmado', 'en_preparacion', 'listo_retiro', 'en_reparto'].includes(order.estado) || order.metodoPago !== 'efectivo') fail('TRANSICION');
          if (typeof order.totalCentavos !== 'string' || !/^[1-9][0-9]*$/.test(order.totalCentavos) || BigInt(order.totalCentavos) > BigInt(Number.MAX_SAFE_INTEGER)) fail('IMPORTE');
          const reservations = await query(conn, 'SELECT estado FROM intentos_reserva WHERE pedido_id=? FOR UPDATE', [orderId]);
          if (one(reservations).estado !== 'confirmado') fail('RESERVA');
          const [updated] = await conn.execute("UPDATE pedidos SET cobro_intento_id=?,cobro_estado='retenido',cobro_actor_id=? WHERE id=? AND cobro_intento_id IS NULL", [intentoId, actor.id, orderId]);
          if (!updated || updated.affectedRows !== 1) fail('INVARIANTE');
          await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [orderId, actor.id, 'cobro_retenido', motivo]);
          return { intentoId, estado: 'retenido', totalCentavos: order.totalCentavos, repetido: false };
        }
        if (order.intentoId !== intentoId || order.cobroActorId !== actor.id || !['retenido', 'incierto', 'pagado'].includes(order.cobroEstado)) fail('CONFLICTO');
        // Solo para futura integración confiable: el llamador deberá haber
        // verificado y persistido el cobro real en Pagos. No está expuesto por HTTP.
        if (accion === 'registrar' && order.cobroEstado !== 'pagado') {
          const [updated] = await conn.execute("UPDATE pedidos SET cobro_estado='pagado' WHERE id=? AND cobro_intento_id=? AND cobro_estado=?", [orderId, intentoId, order.cobroEstado]);
          if (!updated || updated.affectedRows !== 1) fail('INVARIANTE');
          await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [orderId, actor.id, 'cobro_registrado', motivo]);
          return { intentoId, estado: 'pagado', totalCentavos: order.totalCentavos, repetido: false };
        }
        if (accion === 'incierto' && order.cobroEstado === 'pagado') fail('TRANSICION');
        if (accion === 'incierto' && order.cobroEstado === 'retenido') {
          const [updated] = await conn.execute("UPDATE pedidos SET cobro_estado='incierto' WHERE id=? AND cobro_intento_id=? AND cobro_estado='retenido'", [orderId, intentoId]);
          if (!updated || updated.affectedRows !== 1) fail('INVARIANTE');
          await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [orderId, actor.id, 'cobro_incierto', motivo]);
          return { intentoId, estado: 'incierto', totalCentavos: order.totalCentavos, repetido: false };
        }
        return { intentoId, estado: order.cobroEstado, totalCentavos: order.totalCentavos, repetido: true };
      });
    },
    async changeDeliveryFee(actor, cents, reason) {
      if (!actor || actor.rol !== 'administrador' || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
      if (typeof cents !== 'string' || !/^(0|[1-9][0-9]*)$/.test(cents) || BigInt(cents) > MAX ||
          typeof reason !== 'string' || !reason.trim() || reason !== reason.trim() || reason.length > 500) fail('INVALIDO');
      return tx(async (conn) => {
        const before = one(await query(conn, 'SELECT CAST(tarifa_domicilio_centavos AS CHAR) tarifa FROM configuracion_pedidos WHERE id=1 FOR UPDATE', []));
        amount(before.tarifa);
        await conn.execute('UPDATE configuracion_pedidos SET tarifa_domicilio_centavos=? WHERE id=1', [cents]);
        await conn.execute('INSERT INTO auditoria_configuracion_pedidos (actor_id,tarifa_anterior,tarifa_nueva,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [actor.id, before.tarifa, cents, reason]);
        return { tarifaCentavos: cents };
      });
    },
    async prepare(actor, input) {
      validActor(actor);
      const hash = canonical(input);
      // Reintentos ya comprometidos no dependen de la disponibilidad actual
      // del catálogo ni de que el carrito siga existiendo.
      const [previous] = await pool.execute('SELECT id,solicitud_hash FROM pedidos WHERE cliente_id=? AND clave_idempotencia=?', [actor.id, input.clave]);
      const prior = replay(previous, hash);
      if (prior) return prior;
      const [prefetched] = await pool.execute('SELECT CAST(producto_id AS CHAR) productoId,cantidad FROM carrito_items WHERE cliente_id=? ORDER BY producto_id', [actor.id]);
      if (!Array.isArray(prefetched) || !prefetched.length) fail('CARRITO');
      const snapshots = [];
      for (const item of prefetched) {
        if (!item || typeof item.productoId !== 'string' || !ID.test(item.productoId) || BigInt(item.productoId) > MAX ||
            !Number.isInteger(item.cantidad) || item.cantidad < 1 || item.cantidad > 2147483647) fail('INVARIANTE');
        const product = await catalog(item.productoId);
        if (!product || product.id !== item.productoId || product.activo !== true ||
            typeof product.nombre !== 'string' || !product.nombre.trim() || product.nombre.length > 150 ||
            !Number.isInteger(product.stockDisponible) || product.stockDisponible < item.cantidad) fail('STOCK');
        snapshots.push({ ...item, nombre: product.nombre, precio: bounded(centavos(product.precio)) });
      }
      const orderId = uuid(), reservationId = uuid();
      if (!UUID.test(orderId) || !UUID.test(reservationId) || orderId === reservationId) fail('INVARIANTE');
      return tx(async (conn) => {
        // Bloqueo de carrito serializa intentos del mismo cliente, incluso si no
        // existen todavía filas de detalle; idempotencia se consulta antes del carrito.
        const existing = await query(conn, 'SELECT id,solicitud_hash FROM pedidos WHERE cliente_id=? AND clave_idempotencia=?', [actor.id, input.clave]);
        const existingResult = replay(existing, hash);
        if (existingResult) return existingResult;
        const cart = await query(conn, 'SELECT cliente_id FROM carritos WHERE cliente_id=? FOR UPDATE', [actor.id]);
        if (cart.length !== 1) fail('CARRITO');
        // Otra solicitud pudo confirmar mientras esperábamos el bloqueo del carrito.
        const afterLock = await query(conn, 'SELECT id,solicitud_hash FROM pedidos WHERE cliente_id=? AND clave_idempotencia=? FOR SHARE', [actor.id, input.clave]);
        const lockedResult = replay(afterLock, hash);
        if (lockedResult) return lockedResult;
        if (bloqueoCarrito) await exigirCarritoLibre(conn, actor.id);
        const items = await query(conn, 'SELECT CAST(producto_id AS CHAR) productoId,cantidad FROM carrito_items WHERE cliente_id=? ORDER BY producto_id FOR UPDATE', [actor.id]);
        if (!Array.isArray(items) || !items.length) fail('CARRITO');
        if (JSON.stringify(items) !== JSON.stringify(prefetched)) fail('CARRITO_CAMBIADO');
        let subtotal = 0n;
        for (const item of snapshots) { subtotal += BigInt(item.precio) * BigInt(item.cantidad); bounded(subtotal); }
        let fee = 0n;
        if (input.modalidad === 'domicilio') {
          const config = one(await query(conn, 'SELECT CAST(tarifa_domicilio_centavos AS CHAR) tarifa FROM configuracion_pedidos WHERE id=1 FOR SHARE', []));
          fee = amount(config.tarifa); bounded(fee);
        }
        let discount = 0n; let coupon = null;
        if (input.cupon !== null) {
          const rows = await query(conn, 'SELECT CAST(id AS CHAR) id,porcentaje,activo,(inicia_en<=UTC_TIMESTAMP(6) AND termina_en>UTC_TIMESTAMP(6)) vigente FROM cupones WHERE codigo=? FOR SHARE', [input.cupon]);
          coupon = one(rows);
          if (coupon.activo !== 1 || (coupon.vigente !== 1 && coupon.vigente !== '1') || !Number.isInteger(coupon.porcentaje) || coupon.porcentaje < 1 || coupon.porcentaje > 100) fail('CUPON');
          const usage = await query(conn, 'SELECT pedido_id FROM cupon_usos WHERE cupon_id=? AND cliente_id=? FOR SHARE', [coupon.id, actor.id]);
          if (usage.length) fail('CUPON');
          // Centavo más cercano; medio centavo se redondea hacia arriba.
          discount = descuentoCupon(subtotal, coupon.porcentaje);
        }
        const total = subtotal - discount + fee;
        const totals = [subtotal, discount, fee, total].map(bounded);
        await conn.execute('INSERT INTO pedidos (id,cliente_id,clave_idempotencia,solicitud_hash,modalidad,direccion,metodo_pago,estado,subtotal_centavos,descuento_centavos,tarifa_centavos,total_centavos,creado_en) VALUES (?,?,?,?,?,?,?,\'pendiente_confirmacion\',?,?,?,?,UTC_TIMESTAMP(6))',
          [orderId, actor.id, input.clave, hash, input.modalidad, input.direccion, input.metodoPago, ...totals]);
        for (const item of snapshots) await conn.execute('INSERT INTO pedido_items (pedido_id,producto_id,nombre,cantidad,precio_centavos) VALUES (?,?,?,?,?)', [orderId, item.productoId, item.nombre, item.cantidad, item.precio]);
        if (coupon) await conn.execute('INSERT INTO cupon_usos (cupon_id,cliente_id,pedido_id,porcentaje) VALUES (?,?,?,?)', [coupon.id, actor.id, orderId, coupon.porcentaje]);
        await conn.execute('INSERT INTO intentos_reserva (reserva_id,pedido_id,estado,actualizado_en) VALUES (?, ?,\'preparado\',UTC_TIMESTAMP(6))', [reservationId, orderId]);
        if (bloqueoCarrito) await adquirirCompra(conn, actor.id, orderId);
        await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?, ?,\'preparar_reserva\',\'solicitud_cliente\',UTC_TIMESTAMP(6))', [orderId, actor.id]);
        return { pedidoId: orderId, repetido: false, estado: 'pendiente_reconciliacion' };
      });
    },
    // Solo marca la incertidumbre; no interpreta el timeout como rechazo o liberación.
    async markUncertain(reservationId) {
      if (typeof reservationId !== 'string' || !UUID.test(reservationId)) fail('INVALIDO');
      return tx(async (conn) => {
        const rows = await query(conn, 'SELECT r.estado,p.cliente_id FROM intentos_reserva r JOIN pedidos p ON p.id=r.pedido_id WHERE r.reserva_id=? FOR UPDATE OF r FOR SHARE OF p', [reservationId]);
        const row = one(rows);
        if (row.estado === 'incierto') return false;
        if (row.estado !== 'preparado') fail('CONFLICTO');
        const [result] = await conn.execute("UPDATE intentos_reserva SET estado='incierto',actualizado_en=UTC_TIMESTAMP(6) WHERE reserva_id=? AND estado='preparado'", [reservationId]);
        if (!result || result.affectedRows !== 1) fail('INVARIANTE');
        await conn.execute("INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) SELECT pedido_id,?, 'reserva_incierta','resultado_no_verificado',UTC_TIMESTAMP(6) FROM intentos_reserva WHERE reserva_id=?", [String(row.cliente_id), reservationId]);
        return true;
      });
    },
    // Vista previa del carrito para el cliente; no reserva ni confirma nada.
    async preview(actor) {
      validActor(actor);
      const [rows] = await pool.execute('SELECT CAST(producto_id AS CHAR) productoId,cantidad FROM carrito_items WHERE cliente_id=? ORDER BY producto_id', [actor.id]);
      const items = []; let subtotal = 0n;
      for (const row of rows) {
        if (!row || typeof row.productoId !== 'string' || !ID.test(row.productoId) || BigInt(row.productoId) > MAX ||
            !Number.isInteger(row.cantidad) || row.cantidad < 1 || row.cantidad > 2147483647) fail('INVARIANTE');
        const product = await catalog(row.productoId);
        if (!product || product.id !== row.productoId || product.activo !== true ||
            typeof product.nombre !== 'string' || !product.nombre.trim() || product.nombre.length > 150 ||
            !Number.isInteger(product.stockDisponible) || product.stockDisponible < row.cantidad) fail('STOCK');
        const precio = centavos(product.precio);
        subtotal += precio * BigInt(row.cantidad); bounded(subtotal);
        items.push({ productoId: row.productoId, nombre: product.nombre, cantidad: row.cantidad,
          precioCentavos: precio.toString(), subtotalCentavos: (precio * BigInt(row.cantidad)).toString() });
      }
      return { items, subtotalCentavos: subtotal.toString() };
    },
    async tarifaCliente(actor) {
      validActor(actor);
      const [rows] = await pool.execute('SELECT CAST(tarifa_domicilio_centavos AS CHAR) tarifa FROM configuracion_pedidos WHERE id=1', []);
      return bounded(amount(one(rows).tarifa));
    },
    async coupon(codigo) {
      if (typeof codigo !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(codigo)) fail('INVALIDO');
      const [rows] = await pool.execute('SELECT CAST(id AS CHAR) id,porcentaje,activo,(inicia_en<=UTC_TIMESTAMP(6) AND termina_en>UTC_TIMESTAMP(6)) vigente FROM cupones WHERE codigo=?', [codigo]);
      if (!rows.length) return null;
      if (rows.length !== 1) fail('INVARIANTE');
      const row = rows[0];
      if (row.activo !== 1 || (row.vigente !== 1 && row.vigente !== '1') || !Number.isInteger(row.porcentaje) ||
          row.porcentaje < 1 || row.porcentaje > 100) return null;
      return { id: row.id, porcentaje: row.porcentaje };
    },
    async couponUsed(clienteId, couponId) {
      if (typeof clienteId !== 'string' || !ID.test(clienteId) || BigInt(clienteId) > MAX ||
          typeof couponId !== 'string' || !ID.test(couponId) || BigInt(couponId) > MAX) fail('INVALIDO');
      const [rows] = await pool.execute('SELECT 1 FROM cupon_usos WHERE cupon_id=? AND cliente_id=?', [couponId, clienteId]);
      return rows.length > 0;
    },
    // No se puede demostrar pago ni liberación con las interfaces disponibles.
    async readOrder(orderId) {
      if (typeof orderId !== 'string' || !UUID.test(orderId)) fail('INVALIDO');
      return tx(async (conn) => {
        const rows = await query(conn, `SELECT ${orderColumns} FROM pedidos WHERE id=?`, [orderId]);
        if (!rows.length) return null;
        if (rows.length !== 1) fail('INVARIANTE');
        const order = rows[0];
        order.items = await query(conn, `SELECT ${ITEM_COLUMNS} FROM pedido_items WHERE pedido_id=? ORDER BY producto_id`, [orderId]);
        const intent = await query(conn, `SELECT ${INTENT_COLUMNS} FROM intentos_reserva WHERE pedido_id=?`, [orderId]);
        order.reserva = intent[0] || null;
        order.historial = await query(conn, `SELECT CAST(actor_id AS CHAR) actorId,accion,motivo,DATE_FORMAT(ocurrido_en,'%Y-%m-%dT%H:%i:%s.%fZ') ocurridoEn FROM historial_pedido WHERE pedido_id=? ORDER BY id`, [orderId]);
        if (repartidores) {
          order.asignaciones = await query(conn, `SELECT CAST(repartidor_id AS CHAR) repartidorId,CAST(asignado_por AS CHAR) asignadoPor,motivo,DATE_FORMAT(ocurrido_en,'%Y-%m-%dT%H:%i:%s.%fZ') ocurridoEn FROM asignaciones_repartidor WHERE pedido_id=? ORDER BY id`, [orderId]);
        }
        return order;
      });
    },
    async listOrders({ clienteId = null, modalidad = null, repartidorId = null, limite = 50 } = {}) {
      if (clienteId !== null && (typeof clienteId !== 'string' || !ID.test(clienteId) || BigInt(clienteId) > MAX)) fail('INVALIDO');
      if (modalidad !== null && !['retiro', 'domicilio'].includes(modalidad)) fail('INVALIDO');
      if (repartidorId !== null && (typeof repartidorId !== 'string' || !ID.test(repartidorId) || BigInt(repartidorId) > MAX)) fail('INVALIDO');
      if (repartidorId !== null && !repartidores) fail('NO_DISPONIBLE');
      if (!Number.isInteger(limite) || limite < 1 || limite > 100) fail('INVALIDO');
      const where = []; const args = [];
      if (clienteId !== null) { where.push('cliente_id=?'); args.push(clienteId); }
      if (modalidad !== null) { where.push('modalidad=?'); args.push(modalidad); }
      if (repartidorId !== null) { where.push('repartidor_id=?'); args.push(repartidorId); }
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const columns = `id,modalidad,metodo_pago metodoPago,estado,CAST(total_centavos AS CHAR) totalCentavos,
        DATE_FORMAT(creado_en,'%Y-%m-%dT%H:%i:%s.%fZ') creadoEn${repartidores ? ',CAST(repartidor_id AS CHAR) repartidorId' : ''}`;
      const [rows] = await pool.execute(`SELECT ${columns}
        FROM pedidos ${filter} ORDER BY creado_en DESC,id DESC LIMIT ${limite}`, args);
      return rows;
    },
    async setIntent(reservaId, from, to) {
      if (typeof reservaId !== 'string' || !UUID.test(reservaId) || !Array.isArray(from) || !from.length ||
          from.some((state) => !INTENT_STATES.includes(state)) || !INTENT_STATES.includes(to)) fail('INVALIDO');
      const marks = from.map(() => '?').join(',');
      const [result] = await pool.execute(`UPDATE intentos_reserva SET estado=?,actualizado_en=UTC_TIMESTAMP(6) WHERE reserva_id=? AND estado IN (${marks})`, [to, reservaId, ...from]);
      if (result.affectedRows === 1) return true;
      // Si otra operación ya dejó el mismo estado, el reintento es idempotente.
      const [rows] = await pool.execute('SELECT estado FROM intentos_reserva WHERE reserva_id=?', [reservaId]);
      return rows.length === 1 && rows[0].estado === to;
    },
    async note(orderId, actorId, accion, motivo) {
      if (typeof orderId !== 'string' || !UUID.test(orderId) || typeof actorId !== 'string' || !ID.test(actorId) ||
          BigInt(actorId) > MAX || typeof accion !== 'string' || !/^[a-z_]{3,40}$/.test(accion)) fail('INVALIDO');
      validMotivo(motivo);
      await pool.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [orderId, actorId, accion, motivo]);
    },
    // Asignación y reasignación: solo el administrador y solo antes de iniciar
    // el reparto. La validación de que la cuenta es un repartidor habilitado
    // corresponde al llamador (Auth por la puerta interna), nunca a esta capa.
    async asignarRepartidor(actor, orderId, repartidorId, motivo) {
      if (!repartidores) fail('NO_DISPONIBLE');
      if (!actor || actor.rol !== 'administrador' || typeof actor.id !== 'string' || !ID.test(actor.id) || BigInt(actor.id) > MAX) fail('DENEGADO');
      if (typeof orderId !== 'string' || !UUID.test(orderId) ||
          typeof repartidorId !== 'string' || !ID.test(repartidorId) || BigInt(repartidorId) > MAX) fail('INVALIDO');
      validMotivo(motivo);
      return tx(async (conn) => {
        const rows = await query(conn, 'SELECT estado,modalidad,CAST(repartidor_id AS CHAR) repartidorId FROM pedidos WHERE id=? FOR UPDATE', [orderId]);
        if (!rows.length) fail('NO_EXISTE');
        const order = one(rows);
        if (order.modalidad !== 'domicilio' || !['confirmado', 'en_preparacion'].includes(order.estado)) fail('TRANSICION');
        if (order.repartidorId === repartidorId) {
          return { pedidoId: orderId, repartidorId, anterior: order.repartidorId, repetido: true };
        }
        const [result] = await conn.execute('UPDATE pedidos SET repartidor_id=? WHERE id=? AND estado=?', [repartidorId, orderId, order.estado]);
        if (!result || result.affectedRows !== 1) fail('INVARIANTE');
        await conn.execute('INSERT INTO asignaciones_repartidor (pedido_id,repartidor_id,asignado_por,anterior_id,motivo,ocurrido_en) VALUES (?,?,?,?,?,UTC_TIMESTAMP(6))',
          [orderId, repartidorId, actor.id, order.repartidorId, motivo]);
        await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))',
          [orderId, actor.id, 'repartidor_asignado', motivo]);
        return { pedidoId: orderId, repartidorId, anterior: order.repartidorId, repetido: false };
      });
    },
    async transition(actor, orderId, action, motivo) {
      validAnyActor(actor);
      validMotivo(motivo);
      if (typeof orderId !== 'string' || !UUID.test(orderId) || !Object.hasOwn(ACTIONS, action)) fail('INVALIDO');
      const def = ACTIONS[action];
      return tx(async (conn) => {
        const columns = `estado,CAST(cliente_id AS CHAR) clienteId,modalidad,metodo_pago metodoPago${repartidores ? ',CAST(repartidor_id AS CHAR) repartidorId' : ''}`;
        const rows = await query(conn, `SELECT ${columns} FROM pedidos WHERE id=? FOR UPDATE`, [orderId]);
        if (!rows.length) fail('NO_EXISTE');
        const order = one(rows);
        if (!def.roles.includes(actor.rol)) fail('DENEGADO');
        if (actor.rol === 'cliente' && order.clienteId !== actor.id) fail('DENEGADO');
        // Un repartidor solo opera pedidos que tiene asignados y únicamente las
        // acciones de reparto/entrega; la asignación previa es obligatoria.
        if (actor.rol === 'repartidor') {
          if (!repartidores || !['reparto', 'entregar'].includes(action) || order.repartidorId !== actor.id) fail('DENEGADO');
        }
        // Un pedido a domicilio no se despacha ni se entrega sin repartidor
        // asignado. La habilitación de la cuenta se revalida en el servicio
        // contra Auth antes de iniciar el reparto.
        if (repartidores && order.modalidad === 'domicilio' &&
            ['reparto', 'entregar'].includes(action) && order.repartidorId === null) fail('SIN_REPARTIDOR');
        if (barreraCobro && ['cancelar', 'entregar'].includes(action)) {
          const barrier = one(await query(conn, 'SELECT cobro_intento_id intentoId,cobro_estado cobroEstado FROM pedidos WHERE id=?', [orderId]));
          // Cualquier inconsistencia o estado futuro conserva el bloqueo.
          const sinBarrera = barrier.intentoId === null && barrier.cobroEstado === null;
          const pagoRegistrado = typeof barrier.intentoId === 'string' && UUID.test(barrier.intentoId) && barrier.cobroEstado === 'pagado';
          if (action === 'entregar') {
            // La entrega exige un cobro registrado; un pedido sin intento de
            // pago tampoco autoriza la entrega.
            if (!pagoRegistrado) fail('PAGO_PENDIENTE');
          } else if (!sinBarrera) {
            // Código específico: la interfaz explica que existe un cobro y que
            // la cancelación no está permitida. Otros conflictos no lo usan.
            fail('CANCELACION_BLOQUEADA');
          }
        }
        // El cajero solo entrega pedidos de retiro; el reparto es del administrador.
        if (action === 'entregar' && actor.rol === 'cajero' && order.modalidad !== 'retiro') fail('DENEGADO');
        if (def.modalidad && order.modalidad !== def.modalidad) fail('TRANSICION');
        const intent = async () => {
          const value = await query(conn, `SELECT ${INTENT_COLUMNS} FROM intentos_reserva WHERE pedido_id=?`, [orderId]);
          return value[0] || null;
        };
        if (order.estado === def.to) {
          return { estado: order.estado, anterior: order.estado, repetido: true,
            modalidad: order.modalidad, metodoPago: order.metodoPago, reserva: await intent() };
        }
        if (!def.from.includes(order.estado)) fail('TRANSICION');
        const [result] = await conn.execute('UPDATE pedidos SET estado=? WHERE id=? AND estado=?', [def.to, orderId, order.estado]);
        if (!result || result.affectedRows !== 1) fail('INVARIANTE');
        await conn.execute('INSERT INTO historial_pedido (pedido_id,actor_id,accion,motivo,ocurrido_en) VALUES (?,?,?,?,UTC_TIMESTAMP(6))', [orderId, actor.id, action, motivo]);
        return { estado: def.to, anterior: order.estado, repetido: false,
          modalidad: order.modalidad, metodoPago: order.metodoPago, reserva: await intent() };
      });
    }
  });
}
module.exports = { createOrderCore };
