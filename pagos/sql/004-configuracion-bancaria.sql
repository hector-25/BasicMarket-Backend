-- PROPUESTA NO EJECUTADA. Revisar respaldo, esquema, privilegios y destino;
-- ejecutar solo por un DBA con autorización humana separada. MySQL 8.0.16+.
USE basicmarket_pagos_mvp;
CREATE TABLE configuracion_bancaria (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  iv BINARY(12) NOT NULL,
  tag BINARY(16) NOT NULL,
  datos VARBINARY(2048) NOT NULL,
  CONSTRAINT ck_configuracion_bancaria_unica CHECK (id = 1)
) ENGINE=InnoDB;
CREATE TABLE auditoria_configuracion_bancaria (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  motivo VARCHAR(255) NOT NULL,
  creado_en TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB;
-- Permisos por tabla a revisar y conceder manualmente al usuario exclusivo de
-- Pagos: SELECT, INSERT, UPDATE en configuracion_bancaria; INSERT en auditoria.
-- No se crean usuarios ni se conceden privilegios automáticamente.
