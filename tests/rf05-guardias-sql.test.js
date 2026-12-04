'use strict';

const fs = require('fs');
const path = require('path');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

test('la guardia candidata de Catálogo usa lectura de bloqueo y rechaza liberación', () => {
  const sql = read('catalogo', 'reservas', '005_guardia_cobro_candidata.sql');
  expect(sql).toMatch(/BEFORE UPDATE ON reservas_stock/);
  expect(sql).toMatch(/reservas_stock_guardia_cobro[\s\S]*FOR UPDATE/);
  expect(sql).toMatch(/NEW\.estado = 'liberada'/);
  expect(sql).toMatch(/SIGNAL SQLSTATE '45000'/);
  expect(sql).not.toMatch(/^\s*GRANT\s+(?:ALL|DELETE|UPDATE)/m);
});

test('la guardia candidata de Pedidos protege cancelación, entrega y retroceso', () => {
  const sql = read('pedidos', 'sql', '009_guardia_cobro_candidata.sql');
  expect(sql).toMatch(/BEFORE UPDATE ON pedidos/);
  expect(sql).toMatch(/NEW\.estado = 'cancelado'/);
  expect(sql).toMatch(/NEW\.estado = 'entregado' AND NEW\.cobro_estado <> 'pagado'/);
  expect(sql).toMatch(/OLD\.cobro_estado = 'pagado' AND NEW\.cobro_estado <> 'pagado'/);
});
