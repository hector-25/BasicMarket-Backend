'use strict';

const fs = require('fs');
const path = require('path');

test('esquema candidato prepara favoritos sin vincular Auth y fechas automáticas de producto', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../catalogo/sql/001_esquema.sql'), 'utf8');
  const products = sql.match(/CREATE TABLE productos\s*\(([\s\S]*?)\) ENGINE=InnoDB;/)[1];
  const favorites = sql.match(/CREATE TABLE favoritos\s*\(([\s\S]*?)\) ENGINE=InnoDB;/)[1];
  expect(products).toMatch(/registrado_en TIMESTAMP\(6\) NOT NULL DEFAULT CURRENT_TIMESTAMP\(6\)/);
  expect(products).toMatch(/actualizado_en TIMESTAMP\(6\) NOT NULL DEFAULT CURRENT_TIMESTAMP\(6\) ON UPDATE CURRENT_TIMESTAMP\(6\)/);
  expect(favorites).toMatch(/cliente_id BIGINT UNSIGNED NOT NULL/);
  expect(favorites).toMatch(/producto_id BIGINT UNSIGNED NOT NULL/);
  expect(favorites).toMatch(/PRIMARY KEY \(cliente_id,producto_id\)/);
  expect(favorites).toMatch(/FOREIGN KEY \(producto_id\) REFERENCES productos\(id\)/);
  expect(favorites).not.toMatch(/FOREIGN KEY \(cliente_id\)/);
  expect(favorites).not.toMatch(/autenticacion/i);
});

test('permisos candidatos no conceden acceso a favoritos', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../catalogo/sql/003_permisos_candidatos.sql'), 'utf8');
  expect(sql).not.toMatch(/GRANT[^\n]*\.favoritos\b/i);
});

test('GRANT candidatos están comentados y limitados a columnas utilizadas', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../catalogo/sql/003_permisos_candidatos.sql'), 'utf8');
  const lines = sql.split(/\r?\n/).filter((line) => /\bGRANT\b/.test(line));
  expect(lines).toHaveLength(5);
  const expected = {
    categorias: { SELECT: 'id,nombre,activa', INSERT: 'nombre,activa', UPDATE: 'nombre,activa' },
    productos: { SELECT: 'id,codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo',
      INSERT: 'codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo',
      UPDATE: 'nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo' },
    inventario: { SELECT: 'producto_id,disponible,reservado', INSERT: 'producto_id,disponible,reservado', UPDATE: 'disponible' },
    movimientos: { SELECT: 'id,producto_id,tipo,cantidad,motivo,actor_id,fecha',
      INSERT: 'producto_id,tipo,cantidad,motivo,actor_id,anterior,posterior' },
    auditoria: { INSERT: 'actor_id,accion,entidad,entidad_id,antes,despues,motivo' }
  };
  for (const line of lines) {
    expect(line).toMatch(/^-- GRANT /);
    expect(line).not.toMatch(/\bDELETE\b/);
    const table = line.match(/ON basicmarket_catalogo_mvp\.(\w+)/)[1];
    const privileges = Object.fromEntries([...line.matchAll(/\b(SELECT|INSERT|UPDATE) \(([^)]+)\)/g)].map((m) => [m[1], m[2]]));
    expect(privileges).toEqual(expected[table]);
  }
});

test('demo define varios básicos ficticios en transacción con stock cero', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../catalogo/sql/002_demo.sql'), 'utf8');
  expect(sql).toMatch(/START TRANSACTION;/);
  expect(sql).toMatch(/COMMIT;/);
  expect(sql).toMatch(/Arroz de demostración/);
  expect(sql).toMatch(/Leche de demostración/);
  expect(sql).toMatch(/Aceite de demostración/);
  expect(sql).toMatch(/SELECT id,0,0 FROM productos WHERE codigo IN \('DEMO-001','DEMO-002','DEMO-003'\)/);
  expect(sql).not.toMatch(/INSERT INTO (auditoria|movimientos)/i);
});
