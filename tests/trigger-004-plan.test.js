'use strict';

const fs = require('fs');
const path = require('path');

test('004 sigue íntegramente comentado y conserva plan de ensayos de irreversibilidad', () => {
  const text = fs.readFileSync(path.join(__dirname, '../preparacion-autenticacion/migraciones/004-intentos-propuesta.sql'), 'utf8');
  expect(text.split(/\r?\n/).every((line) => !line.trim() || line.trimStart().startsWith('--'))).toBe(true);
  for (const fragment of ['CREATE TRIGGER bu_intentos_irreversibles', "OLD.estado <> 'pendiente'",
    'fecha terminal', 'identidad/HMAC/TTL', 'fuera del TTL', 'una sola fila', 'concurrentemente', 'purga controlada']) {
    expect(text).toContain(fragment);
  }
});

test('transición terminal contrasta reloj UTC y fecha sin prometer vigencia en commit', () => {
  const text = fs.readFileSync(path.join(__dirname, '../preparacion-autenticacion/migraciones/004-intentos-propuesta.sql'), 'utf8');
  const trigger = text.match(/-- CREATE TRIGGER bu_intentos_irreversibles[\s\S]*?-- END;/)[0];
  expect(trigger).toMatch(/OLD\.estado = 'pendiente' AND NEW\.estado IN \('exito', 'fallido'\)/);
  expect(trigger).toMatch(/UTC_TIMESTAMP\(6\) >= OLD\.vence_en/);
  expect(trigger).toMatch(/NEW\.confirmada_en <> UTC_TIMESTAMP\(6\)/);
  expect(text).toContain('no garantiza vigencia hasta COMMIT');
  expect(text).toContain('diferencia con el reloj Node');
});

test('004 documenta DDL candidato y protege estados terminales de sesión y renovación', () => {
  const text = fs.readFileSync(path.join(__dirname, '../preparacion-autenticacion/migraciones/004-intentos-propuesta.sql'), 'utf8');
  for (const fragment of ['CREATE TABLE intentos_autenticacion', 'CREATE TABLE intentos_coordinacion',
    'PRIMARY KEY (solicitud_id, ambito)', 'ck_intento_ttl', 'ix_intento_reservas',
    'CREATE TRIGGER bu_sesiones_irreversibles', 'CREATE TRIGGER bu_renovaciones_irreversibles',
    'OLD.revocada_en IS NOT NULL', 'OLD.utilizada_en IS NOT NULL',
    'BLOQUEO DE DISEÑO', 'actualizada_en = actualizada_en']) {
    expect(text).toContain(fragment);
  }
  const triggers = [...text.matchAll(/-- CREATE TRIGGER[\s\S]*?-- END;/g)].map((m) => m[0]);
  expect(triggers).toHaveLength(3);
  for (const trigger of triggers) {
    expect(trigger).not.toMatch(/\b(?:START\s+TRANSACTION|COMMIT|ROLLBACK|CREATE\s+TABLE|ALTER\s+TABLE|DROP\s+TABLE|TRUNCATE)\b/i);
  }
});
