'use strict';

const { createGenerarYGuardarCotizacion, createCotizacionConVigenciaServidor } = require('./cotizacion-cliente-persistida');
const { createCotizacionClienteStore } = require('./cotizacion-cliente-store');
const actor = { id: '7', rol: 'cliente' };
const id = '11111111-1111-4111-8111-111111111111';
const input = { modalidad: 'retiro', direccion: null, metodoPago: 'efectivo', cupon: null };
const vigenteHasta = '2026-12-07T12:00:00.000Z';

function setup() {
  let row;
  const c = { beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(), destroy: jest.fn(),
    execute: jest.fn(async (sql, args) => {
      if (sql.startsWith('INSERT')) {
        row = { id: args[0], owner: args[1], estado: 'emitida', vigenteHasta: args[2].replace(' ', 'T') + '000Z', snapshot: args[3] };
        return [{ affectedRows: 1 }];
      }
      return [[...(row && row.id === args[0] && row.owner === args[1] ? [row] : [])]];
    }) };
  const core = { preview: jest.fn(async () => ({ items: [{ productoId: '3', nombre: 'Arroz', cantidad: 2, precioCentavos: '120', subtotalCentavos: '240' }], subtotalCentavos: '240' })),
    coupon: jest.fn(), couponUsed: jest.fn(), tarifaCliente: jest.fn() };
  const store = createCotizacionClienteStore({ pool: { getConnection: async () => c } });
  const generar = createGenerarYGuardarCotizacion({ core, store, uuid: () => id });
  return { core, store, generar, c };
}

test('genera y persiste el snapshot autoritativo, aislado por dueño', async () => {
  const { core, store, generar, c } = setup();
  const result = await generar(actor, input, vigenteHasta);
  expect(result).toMatchObject({ estado: 'emitida', vigenteHasta, snapshot: { id, clienteId: '7', totalCentavos: '240', items: [{ productoId: '3', precioCentavos: '120' }] } });
  expect(core.preview).toHaveBeenCalledWith(actor);
  expect(c.commit).toHaveBeenCalledTimes(1);
  expect(await store.obtener(actor, id)).toEqual(result);
  expect(await store.obtener({ ...actor, id: '8' }, id)).toBeNull();
});

test('no retorna éxito ante fallo de persistencia ni commit incierto', async () => {
  const { generar, c } = setup();
  c.execute.mockRejectedValueOnce(Object.assign(new Error('base no disponible'), { code: 'DB_DOWN' }));
  await expect(generar(actor, input, vigenteHasta)).rejects.toMatchObject({ code: 'DB_DOWN' });
  expect(c.rollback).toHaveBeenCalledTimes(1);
  c.commit.mockRejectedValueOnce(new Error('timeout'));
  await expect(generar(actor, input, vigenteHasta)).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(c.destroy).toHaveBeenCalledTimes(1);
});

test('rechaza vigencia omitida, rol incorrecto y datos inválidos sin escribir', async () => {
  const { generar, c } = setup();
  await expect(generar(actor, input)).rejects.toMatchObject({ code: 'INVALIDO' });
  await expect(generar({ ...actor, rol: 'cajero' }, input, vigenteHasta)).rejects.toMatchObject({ code: 'DENEGADO' });
  await expect(generar(actor, { ...input, totalCentavos: '1' }, vigenteHasta)).rejects.toMatchObject({ code: 'INVALIDO' });
  expect(c.execute).not.toHaveBeenCalled();
});

test('fallo del motor no invoca persistencia; requiere repositorio inyectado', async () => {
  const { core, generar, c } = setup();
  core.preview.mockRejectedValueOnce(Object.assign(new Error('catálogo'), { code: 'NO_DISPONIBLE' }));
  await expect(generar(actor, input, vigenteHasta)).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  expect(c.execute).not.toHaveBeenCalled();
  expect(() => createGenerarYGuardarCotizacion({ core })).toThrow('Configuración inválida');
});

test('la composición candidata fija cinco minutos desde el reloj del servidor y permite configurarlo', async () => {
  const { core, store } = setup();
  const ahora = () => Date.parse('2026-12-07T12:00:00.000Z');
  const cotizar = createCotizacionConVigenciaServidor({ core, store, uuid: () => id, ahora });
  const result = await cotizar(actor, input, '2099-01-01T00:00:00.000Z');
  expect(result.vigenteHasta).toBe('2026-12-07T12:05:00.000Z');
  const configurable = createCotizacionConVigenciaServidor({ core, store, uuid: () => id, ahora, vigenciaMs: 60000 });
  expect((await configurable(actor, input)).vigenteHasta).toBe('2026-12-07T12:01:00.000Z');
});

test('vigencia y reloj inválidos fallan cerrados antes de persistir', async () => {
  const { core, store, c } = setup();
  expect(() => createCotizacionConVigenciaServidor({ core, store, vigenciaMs: 0 })).toThrow('Configuración inválida');
  expect(() => createCotizacionConVigenciaServidor({ core, store, vigenciaMs: '300000' })).toThrow('Configuración inválida');
  const cotizar = createCotizacionConVigenciaServidor({ core, store, ahora: () => NaN });
  await expect(cotizar(actor, input)).rejects.toThrow('Configuración inválida');
  expect(c.execute).not.toHaveBeenCalled();
});
