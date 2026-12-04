'use strict';

const fs = require('fs');
const path = require('path');

const text = fs.readFileSync(path.join(__dirname, '../preparacion-autenticacion/migraciones/004-intentos-propuesta.sql'), 'utf8');
const sql = text.split(/\r?\n/).map((line) => line.replace(/^\s*-- ?/, '')).join('\n');
const routine = sql.match(/CREATE DEFINER[\s\S]*?END\$\$/)[0];

test('propuesta completa permanece comentada y sin gestión transaccional en rutina', () => {
  expect(text.split(/\r?\n/).every((line) => !line.trim() || /^\s*--/.test(line))).toBe(true);
  expect(routine).toMatch(/SQL SECURITY DEFINER/);
  expect(routine).not.toMatch(/\b(?:START\s+TRANSACTION|COMMIT|ROLLBACK|CREATE\s+TABLE|ALTER\s+TABLE|TRUNCATE)\b/i);
  expect(text).toContain('autocommit o invocación independiente NO son seguros');
});

test('purga propuesta comprueba ambos ámbitos y retención antes de borrar y auditar', () => {
  expect((routine.match(/FOR UPDATE/g) || [])).toHaveLength(4);
  expect((routine.match(/TIMESTAMPADD\(HOUR, 24/g) || [])).toHaveLength(2);
  expect(routine).toContain('TIMESTAMPADD(MINUTE, 15, confirmada_en)');
  expect(routine).toContain('ROW_COUNT() <> 2');
  expect(routine).toMatch(/DELETE FROM intentos_autenticacion[\s\S]*INSERT INTO auditoria_autenticacion/);
  expect(sql).not.toMatch(/DELETE\s+FROM\s+intentos_coordinacion/i);
});

test('grants candidatos aíslan aplicación y mantenimiento', () => {
  const grants = sql.split('\n').filter((line) => line.startsWith('GRANT '));
  const app = grants.filter((line) => line.includes("'bm_auth_app'"));
  const maintenance = grants.filter((line) => line.includes("'bm_mantenimiento'"));
  expect(app).toHaveLength(8);
  expect(app.join('\n')).not.toMatch(/\b(?:DELETE|CREATE|ALTER|DROP|ALL|GRANT OPTION)\b/i);
  expect(maintenance).toHaveLength(2);
  expect(maintenance.every((grant) => /^GRANT EXECUTE ON PROCEDURE /.test(grant))).toBe(true);
  expect(text).toContain('crecimiento sin límite');
});

test('descubrimiento limitado devuelve solo ID y exige ambos ámbitos elegibles', () => {
  const discovery = sql.match(/CREATE DEFINER[^\n]*PROCEDURE candidatos_purga[\s\S]*?END\$\$/)[0];
  expect(discovery).toMatch(/p_limite < 1 OR p_limite > 100/);
  expect(discovery).toMatch(/SELECT solicitud_id FROM intentos_autenticacion/);
  expect(discovery).toMatch(/GROUP BY solicitud_id[\s\S]*COUNT\(\*\) = 2/);
  expect(discovery).toMatch(/SUM\(ambito = 'correo'\) = 1 AND SUM\(ambito = 'ip'\) = 1/);
  expect(discovery).toMatch(/TIMESTAMPADD\(HOUR, 24[\s\S]*< corte\) = 2/);
  expect(discovery).not.toMatch(/clave_hmac|correo_normalizado|\b(?:START\s+TRANSACTION|COMMIT|ROLLBACK)\b/i);
});

test('auditoría registra identidad declarada, cantidad y correlación tras el borrado', () => {
  expect(routine).toMatch(/REGEXP_LIKE\(p_responsable/);
  expect(routine).toMatch(/DELETE FROM intentos_autenticacion[\s\S]*INSERT INTO auditoria_autenticacion[\s\S]*p_responsable[\s\S]*cantidad=2[\s\S]*p_id/);
  expect(text).toContain('evidencia externa, no autenticación');
});
