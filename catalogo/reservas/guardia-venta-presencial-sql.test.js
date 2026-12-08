'use strict';

// Comprobaciones estáticas: no sustituyen la ejecución con MySQL real.
const fs = require('node:fs');
const path = require('node:path');
const sql = fs.readFileSync(path.join(__dirname, '008_guardia_venta_presencial_candidata.sql'), 'utf8');
test('trigger persistente rechaza consumo RF09 sin marcador o sin evidencia, sin depender de flag', () => {
  expect(sql).toMatch(/CREATE TRIGGER reservas_venta_presencial_guardia_bu BEFORE UPDATE ON reservas_stock/);
  expect(sql).toMatch(/\(marcada <> 0 OR OLD\.motivo='venta_presencial'\) AND NEW\.estado='consumida'/);
  expect(sql).toMatch(/IF marcada <> 1 THEN\s+SIGNAL SQLSTATE '45000'/);
  expect(sql).toMatch(/WHERE reserva_id=OLD\.id FOR UPDATE;\s+IF verificada <> 1 THEN\s+SIGNAL SQLSTATE '45000'/);
  const trigger = sql.slice(sql.indexOf('CREATE TRIGGER'), sql.indexOf('END//'));
  expect(trigger).not.toMatch(/CATALOGO_VENTA_PRESENCIAL_CANDIDATA/);
});
test('liberación marcada se rechaza, sin extender la regla a reservas ordinarias no marcadas', () => {
  expect(sql).toMatch(/IF marcada <> 0 AND NEW\.estado='liberada' THEN\s+SIGNAL SQLSTATE '45000'/);
  expect(sql).toMatch(/IF \(marcada <> 0 OR OLD\.motivo='venta_presencial'\) AND NEW\.estado='consumida'/);
});
test('identidad inmutable y transiciones históricas no pueden evadir la guardia', () => {
  expect(sql).toMatch(/OLD\.motivo='venta_presencial' OR marcada <> 0/);
  for (const campo of ['id', 'actor_id', 'motivo']) {
    expect(sql).toContain(`NOT (OLD.${campo} <=> NEW.${campo})`);
  }
  expect(sql).toMatch(/OLD\.estado='reservada' AND NEW\.estado IN \('liberada','consumida'\)/);
  expect(sql).toMatch(/Transicion presencial invalida/);
});
