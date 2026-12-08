-- CANDIDATO NO EJECUTADO. Requiere revisión, respaldo y autorización humana.
-- RF-11: repartidor actual y trazabilidad de asignaciones. No modifica pagos
-- ni inventario; el estado del pedido conserva sus transiciones existentes.
USE basicmarket_pedidos_mvp;
ALTER TABLE pedidos
  ADD COLUMN repartidor_id BIGINT UNSIGNED NULL,
  ADD KEY ix_pedido_repartidor (repartidor_id,estado,creado_en);
CREATE TABLE asignaciones_repartidor (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  repartidor_id BIGINT UNSIGNED NOT NULL,
  asignado_por BIGINT UNSIGNED NOT NULL,
  anterior_id BIGINT UNSIGNED NULL,
  motivo VARCHAR(500) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  KEY ix_asignacion_pedido (pedido_id,id),
  KEY ix_asignacion_repartidor (repartidor_id,ocurrido_en),
  CONSTRAINT fk_asignacion_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
) ENGINE=InnoDB;
