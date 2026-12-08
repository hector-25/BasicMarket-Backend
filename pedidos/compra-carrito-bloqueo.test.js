'use strict';

const { bloquearCarrito, exigirCarritoLibre, adquirirCompra } = require('./compra-carrito-bloqueo');
const pedido = '00000000-0000-4000-8000-000000000001';
const otro = '00000000-0000-4000-8000-000000000002';

function conexion(actual = null) {
  return { execute: jest.fn(async (sql) => {
    if (sql.startsWith('SELECT cliente_id')) return [[{ cliente_id: '1' }]];
    if (sql.startsWith('SELECT pedido_id')) return [actual ? [{ pedidoId: actual }] : []];
    if (sql.startsWith('INSERT')) return [{ affectedRows: 1 }];
    throw new Error('SQL inesperado');
  }) };
}

test('adquiere bajo el lock del carrito y permite reintento del mismo pedido', async () => {
  const c = conexion();
  await expect(adquirirCompra(c, '1', pedido)).resolves.toEqual({ repetido: false });
  expect(c.execute.mock.calls.map(([sql]) => sql)).toEqual([
    expect.stringContaining('carritos WHERE cliente_id=? FOR UPDATE'),
    expect.stringContaining('rf03_compra_carrito_activa WHERE cliente_id=? FOR UPDATE'),
    expect.stringContaining('INSERT INTO rf03_compra_carrito_activa')
  ]);
  await expect(adquirirCompra(conexion(pedido), '1', pedido)).resolves.toEqual({ repetido: true });
});

test('otra compra o mutación encuentra el marcador y falla cerrada', async () => {
  await expect(adquirirCompra(conexion(pedido), '1', otro)).rejects.toMatchObject({ code: 'CONFLICTO' });
  await expect(exigirCarritoLibre(conexion(pedido), '1')).rejects.toMatchObject({ code: 'CONFLICTO' });
  await expect(exigirCarritoLibre(conexion(), '1')).resolves.toBeUndefined();
});

test('rechaza entradas inválidas, esquema ausente y marcadores inconsistentes', async () => {
  await expect(bloquearCarrito(conexion(), '0')).rejects.toMatchObject({ code: 'INVALIDO' });
  await expect(adquirirCompra(conexion(), '1', 'incorrecto')).rejects.toMatchObject({ code: 'INVALIDO' });
  await expect(bloquearCarrito(conexion('incorrecto'), '1')).rejects.toMatchObject({ code: 'INVARIANTE' });
  const c = conexion(); c.execute.mockRejectedValueOnce(new Error('dependencia'));
  await expect(exigirCarritoLibre(c, '1')).rejects.toThrow('dependencia');
});
