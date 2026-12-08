'use strict';
const { createCotizacionClienteStore } = require('./cotizacion-cliente-store');
const actor = { id: '7', rol: 'cliente' };
const id = '11111111-1111-4111-8111-111111111111';
const vigente = '2026-12-07T12:00:00.000Z';
const snapshot = { id, clienteId: '7', modalidad: 'retiro', direccion: null, metodoPago: 'efectivo', cupon: null,
  items: [{ productoId: '3', nombre: 'Producto', cantidad: 2, precioCentavos: '120', subtotalCentavos: '240' }],
  subtotalCentavos: '240', descuentoCentavos: '0', tarifaCentavos: '0', totalCentavos: '240' };
function setup() {
  let row;
  const c = { beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql, args) => {
      if (sql.startsWith('INSERT')) { row = { id: args[0], owner: args[1], estado: 'emitida', vigenteHasta: args[2].replace(' ', 'T') + '000Z', snapshot: args[3] }; return [{ affectedRows: 1 }]; }
      return [[...(row && row.id === args[0] && row.owner === args[1] ? [row] : [])]];
    }) };
  return { c, store: createCotizacionClienteStore({ pool: { getConnection: async () => c } }) };
}
test('persiste el snapshot con vigencia explícita y solo lo consulta su dueño', async () => {
  const { store, c } = setup();
  expect(await store.guardar(actor, snapshot, vigente)).toEqual({ snapshot, estado: 'emitida', vigenteHasta: vigente });
  expect(await store.obtener(actor, id)).toEqual({ snapshot, estado: 'emitida', vigenteHasta: vigente });
  expect(await store.obtener({ ...actor, id: '8' }, id)).toBeNull();
  expect(c.execute.mock.calls[1][1]).toEqual([id, '7']);
});
test('rechaza rol, vigencia ausente y snapshot inconsistente sin consultar MySQL', async () => {
  const { store, c } = setup();
  await expect(store.guardar({ ...actor, rol: 'cajero' }, snapshot, vigente)).rejects.toMatchObject({ code: 'DENEGADO' });
  await expect(store.guardar(actor, snapshot)).rejects.toMatchObject({ code: 'INVALIDO' });
  await expect(store.guardar(actor, { ...snapshot, totalCentavos: '1' }, vigente)).rejects.toMatchObject({ code: 'INVARIANTE' });
  await expect(store.guardar(actor, { ...snapshot, clienteId: '8' }, vigente)).rejects.toMatchObject({ code: 'INVARIANTE' });
  expect(c.execute).not.toHaveBeenCalled();
});
test('fallo de escritura revierte; commit incierto destruye conexión', async () => {
  const { store, c } = setup(); c.execute.mockRejectedValueOnce(new Error('indisponible'));
  await expect(store.guardar(actor, snapshot, vigente)).rejects.toThrow('indisponible');
  expect(c.rollback).toHaveBeenCalled(); expect(c.release).toHaveBeenCalled();
  c.commit.mockRejectedValueOnce(new Error('timeout'));
  await expect(store.guardar(actor, snapshot, vigente)).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(c.destroy).toHaveBeenCalled();
});
test('datos persistidos corruptos fallan cerrados', async () => {
  const { store, c } = setup();
  c.execute.mockResolvedValueOnce([[{ estado: 'emitida', vigenteHasta: '2026-12-07T12:00:00.000000Z', snapshot: '{' }]]);
  await expect(store.obtener(actor, id)).rejects.toMatchObject({ code: 'INVARIANTE' });
  expect(c.release).toHaveBeenCalled();
});
