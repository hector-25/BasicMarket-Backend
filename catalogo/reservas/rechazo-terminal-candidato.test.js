'use strict';

const { createReservas } = require('./index');

const input = { id: '11111111-1111-4111-8111-111111111111', actorId: '7', motivo: 'pedido', metodo: 'efectivo',
  items: [{ productoId: '1', cantidad: 1, precioCentavosEsperado: '125' }] };

function setup() {
  let claim = null;
  let product = { activo: true, disponible: 0, reservado: 0, precio: '1.25' };
  let tail = Promise.resolve();
  const create = jest.fn();
  const store = {
    get: jest.fn(),
    transaction(work) {
      const run = tail.then(async () => {
        let staged = claim;
        const result = await work({
          claim: async (id, hash) => { if (staged) return staged; staged = { hash, result: null }; return null; },
          finishClaim: async (id, hash, result) => { staged = { hash, result }; },
          lockProduct: async () => product,
          lockReservation: async () => { throw new Error('no debe consultar reserva rechazada'); },
          createReservation: create,
          changeInventory: jest.fn()
        });
        claim = staged;
        return result;
      });
      tail = run.catch(() => {});
      return run;
    }
  };
  return { store, create, setProduct: (v) => { product = v; } };
}

test('el rechazo confirmado serializa reintentos y sobrevive al cambio de stock y al apagado', async () => {
  const s = setup();
  const candidate = createReservas(s.store, { rechazoTerminalCandidato: true });
  const results = await Promise.allSettled([candidate.crear(input), candidate.crear(input)]);
  expect(results.map((r) => r.reason.code)).toEqual(['STOCK_O_PRODUCTO', 'STOCK_O_PRODUCTO']);
  s.setProduct({ activo: true, disponible: 1, reservado: 0, precio: '1.25' });
  await expect(createReservas(s.store).crear(input)).rejects.toMatchObject({ code: 'STOCK_O_PRODUCTO' });
  await expect(candidate.crear({ ...input, motivo: 'otro' })).rejects.toMatchObject({ code: 'CONFLICTO' });
  expect(s.create).not.toHaveBeenCalled();
});

test('precio rechazado queda terminal y errores de commit no se convierten en rechazo definitivo', async () => {
  const s = setup();
  s.setProduct({ activo: true, disponible: 1, reservado: 0, precio: '1.26' });
  const candidate = createReservas(s.store, { rechazoTerminalCandidato: true });
  await expect(candidate.crear(input)).rejects.toMatchObject({ code: 'PRECIO' });
  s.setProduct({ activo: true, disponible: 1, reservado: 0, precio: '1.25' });
  await expect(candidate.crear(input)).rejects.toMatchObject({ code: 'PRECIO' });
  const failed = createReservas({ get: jest.fn(), transaction: async () => { throw Object.assign(new Error(), { code: 'COMMIT_INCIERTO' }); } }, { rechazoTerminalCandidato: true });
  await expect(failed.crear(input)).rejects.toMatchObject({ code: 'COMMIT_INCIERTO' });
});
