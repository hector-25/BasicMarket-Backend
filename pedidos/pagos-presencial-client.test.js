'use strict';
const { createPagosPresencialClient } = require('./pagos-presencial-client');
const clave = '22222222-2222-4222-8222-222222222222';
const cajaId = '11111111-1111-4111-8111-111111111111';
const ventaId = '33333333-3333-4333-8333-333333333333';
const input = { clave, cajaId, ventaId, cajeroId: '7' };
const pago = { ...input, reservaId: clave, importeCentavos: '120', estado: 'pagado' };
const client = (fetchImpl) => createPagosPresencialClient({ fetchImpl, serviceAuth: { token: () => 'token-ficticio' } });
test('envía HMAC interno y valida pago', async () => {
  const fetchImpl = jest.fn(async () => ({ status: 200, json: async () => ({ pago }) }));
  expect(await client(fetchImpl).cobrar(input)).toEqual({ kind: 'ok', pago });
  expect(fetchImpl.mock.calls[0][1].headers['x-service-token']).toBe('token-ficticio');
});
test.each([404, 409, 503])('HTTP %s no demuestra ausencia de cobro', async (status) => {
  expect(await client(async () => ({ status })).consultar(clave)).toEqual({ kind: 'unknown' });
});
test('timeout y pago incoherente quedan inciertos', async () => {
  expect(await client(async () => { throw new Error(); }).cobrar(input)).toEqual({ kind: 'unknown' });
  expect(await client(async () => ({ status: 200, json: async () => ({ pago: { ...pago, cajaId: ventaId } }) })).cobrar(input)).toEqual({ kind: 'unknown' });
});
