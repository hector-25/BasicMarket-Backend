-- CANDIDATO ADITIVO NO EJECUTADO. Requiere revisión, respaldo y autorización humana.
USE basicmarket_pedidos_mvp;
CREATE TABLE rf09_cajas (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  cajero_id BIGINT UNSIGNED NOT NULL,
  estado ENUM('abierta','cerrada') NOT NULL,
  cajero_abierto BIGINT UNSIGNED GENERATED ALWAYS AS (CASE WHEN estado='abierta' THEN cajero_id ELSE NULL END) STORED,
  saldo_inicial BIGINT UNSIGNED NOT NULL,
  abierta_en DATETIME(6) NOT NULL,
  cerrada_en DATETIME(6) NULL,
  UNIQUE KEY uq_rf09_caja_abierta (cajero_abierto),
  KEY ix_rf09_caja_cajero (cajero_id, abierta_en)
) ENGINE=InnoDB;
CREATE TABLE rf09_operaciones (
  clave CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  tipo ENUM('apertura','cierre') NOT NULL,
  solicitud_hash BINARY(32) NOT NULL,
  estado ENUM('pendiente','incierto','completado') NOT NULL,
  resultado JSON NULL,
  creado_en DATETIME(6) NOT NULL
) ENGINE=InnoDB;
CREATE TABLE rf09_ventas (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  caja_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  estado ENUM('pendiente','incierto','completada') NOT NULL,
  total_centavos BIGINT UNSIGNED NOT NULL,
  resultado JSON NULL,
  creada_en DATETIME(6) NOT NULL,
  KEY ix_rf09_venta_caja (caja_id,estado),
  CONSTRAINT fk_rf09_venta_caja FOREIGN KEY (caja_id) REFERENCES rf09_cajas(id)
) ENGINE=InnoDB;
CREATE TABLE rf09_auditoria_caja (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  caja_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion ENUM('apertura','cierre') NOT NULL,
  motivo VARCHAR(100) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  CONSTRAINT fk_rf09_auditoria_caja FOREIGN KEY (caja_id) REFERENCES rf09_cajas(id)
) ENGINE=InnoDB;
-- Toda escritura de ventas debe serializarse con el cierre mediante la fila
-- de caja. Revisar con MySQL real antes de otorgar escritura a ventas.
DELIMITER $$
CREATE TRIGGER rf09_venta_bi BEFORE INSERT ON rf09_ventas FOR EACH ROW
BEGIN
  DECLARE caja_estado VARCHAR(16) DEFAULT NULL;
  SELECT estado INTO caja_estado FROM rf09_cajas WHERE id=NEW.caja_id FOR UPDATE;
  IF caja_estado IS NULL OR caja_estado <> 'abierta' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Caja no disponible';
  END IF;
END$$
CREATE TRIGGER rf09_venta_bu BEFORE UPDATE ON rf09_ventas FOR EACH ROW
BEGIN
  DECLARE caja_estado VARCHAR(16) DEFAULT NULL;
  IF NEW.caja_id <> OLD.caja_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Caja inmutable';
  END IF;
  SELECT estado INTO caja_estado FROM rf09_cajas WHERE id=OLD.caja_id FOR UPDATE;
  IF caja_estado IS NULL OR caja_estado <> 'abierta' THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Caja no disponible';
  END IF;
END$$
DELIMITER ;
CREATE SQL SECURITY DEFINER VIEW rf09_guardia_ventas AS
SELECT TRIGGER_NAME nombre FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='rf09_ventas'
  AND TRIGGER_NAME IN ('rf09_venta_bi','rf09_venta_bu');
