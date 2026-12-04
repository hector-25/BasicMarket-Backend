-- Candidato para MySQL 8.0.16+; revisar y ejecutar manualmente solo tras autorización.
-- No contiene datos ni referencias a bases de otros servicios.
CREATE DATABASE IF NOT EXISTS basicmarket_pagos_mvp CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE basicmarket_pagos_mvp;

CREATE TABLE intento_pago (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_idempotencia CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  metodo VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  importe_centavos BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  -- Solo el abandono local, sin operación externa, libera la exclusión.
  pedido_exclusivo CHAR(36) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (CASE WHEN estado = 'abandonado' THEN NULL ELSE pedido_id END) STORED,
  creado_en TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY uq_intento_clave (clave_idempotencia),
  UNIQUE KEY uq_intento_pedido_activo (pedido_exclusivo),
  CONSTRAINT ck_intento_metodo CHECK (metodo IN ('efectivo', 'transferencia', 'tarjeta')),
  CONSTRAINT ck_intento_importe CHECK (importe_centavos > 0 AND importe_centavos <= 9007199254740991),
  CONSTRAINT ck_intento_estado CHECK (estado IN ('preparado', 'abandonado', 'pagado'))
) ENGINE=InnoDB;

CREATE TABLE auditoria_pago (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  intento_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(255) NOT NULL,
  creado_en TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  KEY ix_auditoria_intento (intento_id),
  CONSTRAINT fk_auditoria_intento FOREIGN KEY (intento_id) REFERENCES intento_pago (id),
  CONSTRAINT ck_auditoria_accion CHECK (accion IN ('preparar', 'abandonar', 'confirmar_efectivo'))
) ENGINE=InnoDB;
