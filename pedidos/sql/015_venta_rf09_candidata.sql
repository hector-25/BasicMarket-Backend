-- CANDIDATO NO EJECUTADO. Aplicar exclusivamente tras revisión humana de 013.
-- Añade el tipo de operación y el snapshot durable; no habilita cobros.
USE basicmarket_pedidos_mvp;
ALTER TABLE rf09_operaciones MODIFY COLUMN tipo ENUM('apertura','cierre','venta') NOT NULL;
ALTER TABLE rf09_ventas
  ADD COLUMN clave CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN cajero_id BIGINT UNSIGNED NULL,
  ADD COLUMN solicitud JSON NULL,
  ADD COLUMN cotizacion JSON NULL,
  ADD COLUMN fase ENUM('preparada','cobro_retenido') NOT NULL DEFAULT 'preparada',
  ADD UNIQUE KEY uq_rf09_venta_clave (clave);
CREATE TABLE rf09_auditoria_venta (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  venta_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion VARCHAR(40) NOT NULL,
  motivo VARCHAR(100) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  CONSTRAINT fk_rf09_auditoria_venta FOREIGN KEY (venta_id) REFERENCES rf09_ventas(id)
) ENGINE=InnoDB;
