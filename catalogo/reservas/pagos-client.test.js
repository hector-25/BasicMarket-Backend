'use strict';

const { createPagosClient } = require('./pagos-client');
const id = 'a0000000-0000-4000-8000-000000000000';
const auth = { token: () => 'firma-simulada' };
const result = { clave: id, reservaId: id, estado: 'pagado', irreversible: true };
test('consulta por Gateway con identidad de servicio sin reenviar identidad de usuario', async () => {
  const fetchImpl = jest.fn(async () => ({ status: 200, json: async () => result }));
  expect(await createPagosClient({ gatewayPort: 4000, serviceAuth: auth, fetchImpl }).consultar(id)).toEqual(result);
  expect(fetchImpl).toHaveBeenCalledWith(`http://127.0.0.1:4000/api/interno/pagos/ventas-presenciales/${id}`, expect.objectContaining({ method: 'GET', redirect: 'error', headers: { 'x-service-token': 'firma-simulada' } }));
});
test.each([401, 403, 404, 409, 500, 503])('HTTP %s no demuestra ausencia de pago', async (status) => {
  const client = createPagosClient({ serviceAuth: auth, fetchImpl: async () => ({ status }) });
  await expect(client.consultar(id)).rejects.toMatchObject({ code: 'INCIERTO' });
});
test.each([null, { ...result, reservaId: 'otro' }, { ...result, irreversible: 'true' }, { ...result, extra: 1 }])('rechaza respuesta incompatible', async (body) => {
  const client = createPagosClient({ serviceAuth: auth, fetchImpl: async () => ({ status: 200, json: async () => body }) });
  await expect(client.consultar(id)).rejects.toMatchObject({ code: 'INCIERTO' });
});
test('timeout, JSON inválido y UUID inválido fallan cerrado', async () => {
  const client = createPagosClient({ serviceAuth: auth, fetchImpl: async () => { throw new Error('timeout'); } });
  await expect(client.consultar(id)).rejects.toMatchObject({ code: 'INCIERTO' });
  await expect(client.consultar('no')).rejects.toMatchObject({ code: 'INVALIDO' });
  const invalid = createPagosClient({ serviceAuth: auth, fetchImpl: async () => ({ status: 200, json: async () => { throw new Error('json'); } }) });
  await expect(invalid.consultar(id)).rejects.toMatchObject({ code: 'INCIERTO' });
});
