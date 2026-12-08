'use strict';
const { createVentaFasesStore } = require('./venta-presencial-fases-store');
const clave = '22222222-2222-4222-8222-222222222222';
const cajaId = '11111111-1111-4111-8111-111111111111';
const id = '33333333-3333-4333-8333-333333333333';
const actor = { id: '7', rol: 'cajero' };
const reserva = { id: clave, estado: 'reservada', totalCentavos: '460', items: [{ productoId: '1', cantidad: 2, precio: '2.30' }] };
const pago = { clave, reservaId: clave, ventaId: id, cajaId, cajeroId: '7', importeCentavos: '460', estado: 'pagado' };
function fixture() {
  let row = { id, clave, cajaId, actorId: '7', estado: 'pendiente', fase: 'preparada', totalCentavos: '460', solicitud: { cajaId, items: [{ productoId: '1', cantidad: 2 }], totalEsperadoCentavos: '460', efectivoRecibidoCentavos: '500' }, cotizacion: { items: [{ productoId: '1', nombre: 'Producto' }] }, reserva: null, pago: null, resultado: null, creadaEn: '2026-12-05T00:00:00.000000Z' };
  let op = { actorId: '7', tipo: 'venta', estado: 'pendiente', resultado: null }; let snapshot; let failAudit = false;
  const c = { beginTransaction: jest.fn(async () => { snapshot = structuredClone({ row, op }); }), commit: jest.fn(), rollback: jest.fn(async () => { ({ row, op } = snapshot); }), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql, args) => {
      if (sql.startsWith('SELECT CAST(actor_id')) return [[structuredClone(op)]];
      if (sql.startsWith('SELECT caja_id')) return [[{ cajaId }]];
      if (sql.startsWith('SELECT CAST(cajero_id')) return [[{ cajeroId: '7', estado: 'abierta' }]];
      if (sql.startsWith('SELECT id,clave')) return [[structuredClone(row)]];
      if (sql.startsWith('UPDATE rf09_ventas SET fase=?')) { row.fase = args[0]; if (sql.includes('evidencia_reserva')) row.reserva = JSON.parse(args[1]); if (sql.includes('evidencia_pago')) row.pago = JSON.parse(args[1]); return [{ affectedRows: 1 }]; }
      if (sql.startsWith("UPDATE rf09_ventas SET fase='completada'")) { row.fase = 'completada'; row.estado = 'completada'; row.resultado = JSON.parse(args[0]); return [{ affectedRows: 1 }]; }
      if (sql.startsWith('UPDATE rf09_operaciones')) { op.estado = 'completado'; op.resultado = JSON.parse(args[0]); return [{ affectedRows: 1 }]; }
      if (sql.startsWith('INSERT INTO rf09_auditoria_venta')) { if (failAudit) throw new Error('audit unavailable'); return [{ affectedRows: 1 }]; }
      throw new Error(`unexpected SQL: ${sql}`);
    }) };
  return { c, store: createVentaFasesStore({ pool: { getConnection: async () => c } }), failAudit: (value = true) => { failAudit = value; }, state: () => row };
}
test('registra fases y reintentos sin duplicar auditoría, completa una sola vez', async () => {
  const { c, store } = fixture();
  await store.registrarReserva(actor, clave, reserva); await store.registrarReserva(actor, clave, reserva);
  await store.retenerCobro(actor, clave); await store.retenerCobro(actor, clave);
  await store.registrarPago(actor, clave, pago); await store.registrarPago(actor, clave, pago);
  const result = await store.completar(actor, clave, pago, { id: clave, estado: 'consumida' });
  expect(result.venta).toMatchObject({ estado: 'completada', cambioCentavos: '40', totalCentavos: '460' });
  expect(await store.completar(actor, clave, pago, { id: clave, estado: 'consumida' })).toEqual(result);
  expect(c.execute.mock.calls.filter(([sql]) => sql.startsWith('INSERT INTO rf09_auditoria_venta'))).toHaveLength(4);
});
test('error de auditoría revierte fase y permite reintento seguro', async () => {
  const { c, store, failAudit, state } = fixture(); failAudit();
  await expect(store.registrarReserva(actor, clave, reserva)).rejects.toThrow();
  expect(c.rollback).toHaveBeenCalled(); expect(state().fase).toBe('preparada');
  failAudit(false); await store.registrarReserva(actor, clave, reserva); expect(state().fase).toBe('reservada');
});
test('no completa sin evidencia de consumo y conserva el pago', async () => {
  const { store, state } = fixture();
  await store.registrarReserva(actor, clave, reserva); await store.retenerCobro(actor, clave); await store.registrarPago(actor, clave, pago);
  await expect(store.completar(actor, clave, pago, { id: clave, estado: 'reservada' })).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(state().fase).toBe('pagada');
});
test('commit incierto destruye conexión y no afirma éxito', async () => {
  const { c, store } = fixture(); c.commit.mockRejectedValueOnce(new Error('timeout'));
  await expect(store.registrarReserva(actor, clave, reserva)).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(c.destroy).toHaveBeenCalled(); expect(c.rollback).not.toHaveBeenCalled();
});
test('rechaza reserva con precio distinto, pago ajeno y actor ajeno', async () => {
  const { store } = fixture();
  await expect(store.registrarReserva(actor, clave, { ...reserva, items: [{ ...reserva.items[0], precio: '2.31' }] })).rejects.toMatchObject({ code: 'INCIERTO' });
  await store.registrarReserva(actor, clave, reserva); await store.retenerCobro(actor, clave);
  await expect(store.registrarPago(actor, clave, { ...pago, cajaId: clave })).rejects.toMatchObject({ code: 'INCIERTO' });
  await expect(store.obtener({ id: '8', rol: 'cajero' }, clave)).rejects.toMatchObject({ code: 'DENEGADO' });
});
