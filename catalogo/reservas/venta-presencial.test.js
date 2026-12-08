'use strict';

const { createVentaPresencial } = require('./venta-presencial');
const id = 'a0000000-0000-4000-8000-000000000000';
function setup() {
  const row = { id, actorId: '1', motivo: 'venta_presencial', estado: 'reservada', protegida: false };
  let current = Promise.resolve(); let movements = 0; let vigente = true;
  const tx = {
    lockReserva: async () => ({ ...row }),
    vigente: async () => vigente,
    insertarProteccion: async () => { row.protegida = true; },
    consumir: async () => { movements++; row.estado = 'consumida'; row.resultado = { id, estado: 'consumida' }; return row.resultado; }
  };
  const store = { transaction: (fn) => { const next = current.then(() => fn(tx)); current = next.catch(() => {}); return next; } };
  const pagos = { consultar: jest.fn(async () => ({ clave: id, reservaId: id, estado: 'pagado', irreversible: true })) };
  return { row, pagos, service: createVentaPresencial({ store, pagos }), movements: () => movements, vencer: () => { vigente = false; } };
}

test('protección y consumo son idempotentes incluso ante concurrencia simulada', async () => {
  const s = setup();
  await Promise.all([s.service.proteger(id, '1'), s.service.proteger(id, '1')]);
  const results = await Promise.all([s.service.consumir(id, '1'), s.service.consumir(id, '1')]);
  expect(results).toEqual([{ id, estado: 'consumida' }, { id, estado: 'consumida' }]);
  expect(s.movements()).toBe(1);
});
test('no protege vencidas ni acepta identidad inválida', async () => {
  const s = setup(); s.vencer();
  await expect(s.service.proteger(id, '1')).rejects.toMatchObject({ code: 'VENCIDA' });
  await expect(s.service.proteger('incorrecto', '1')).rejects.toMatchObject({ code: 'INVALIDO' });
  expect(s.row.protegida).toBe(false);
});
test.each([null, { clave: id, reservaId: id, estado: 'pendiente', irreversible: true },
  { clave: id, reservaId: 'otra', estado: 'pagado', irreversible: true },
  { clave: id, reservaId: id, estado: 'pagado', irreversible: false }])('evidencia ambigua %p falla cerrada', async (pago) => {
  const s = setup(); await s.service.proteger(id, '1'); s.pagos.consultar.mockResolvedValue(pago);
  await expect(s.service.consumir(id, '1')).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(s.movements()).toBe(0);
});
test('caída de Pagos o ausencia de barrera impide consumo', async () => {
  const s = setup(); s.pagos.consultar.mockRejectedValueOnce(new Error('timeout'));
  await expect(s.service.consumir(id, '1')).rejects.toMatchObject({ code: 'INCIERTO' });
  await expect(s.service.consumir(id, '1')).rejects.toMatchObject({ code: 'INCIERTO' });
  expect(s.movements()).toBe(0);
});
test('consulta expone estado y protección bajo transacción', async () => {
  const s = setup();
  expect(await s.service.consultar(id)).toEqual({ id, estado: 'reservada', protegida: false });
  await s.service.proteger(id, '1');
  expect(await s.service.consultar(id)).toEqual({ id, estado: 'reservada', protegida: true });
});
test('otro actor no puede proteger ni consumir, incluso en reintentos', async () => {
  const s = setup();
  await expect(s.service.proteger(id, '2')).rejects.toMatchObject({ code: 'DENEGADO' });
  await s.service.proteger(id, '1');
  await expect(s.service.proteger(id, '2')).rejects.toMatchObject({ code: 'DENEGADO' });
  await expect(s.service.consumir(id, '2')).rejects.toMatchObject({ code: 'DENEGADO' });
  await s.service.consumir(id, '1');
  await expect(s.service.consumir(id, '2')).rejects.toMatchObject({ code: 'DENEGADO' });
  expect(s.movements()).toBe(1);
});
