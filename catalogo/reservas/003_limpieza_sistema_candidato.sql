-- CANDIDATO MANUAL, NO EJECUTADO. Requiere 001 y 002 revisados.
-- Auditoría separada para vencimientos automáticos. La tabla humana
-- reservas_stock_historial exige actor_id NOT NULL y no debe recibir una
-- identidad de sistema ficticia.
CREATE TABLE reservas_stock_historial_sistema (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reserva_id VARBINARY(128) NOT NULL,
  producto_id BIGINT UNSIGNED NOT NULL,
  accion ENUM('liberar') NOT NULL,
  actor_sistema VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  fecha DATETIME(6) NOT NULL,
  UNIQUE KEY uq_sistema_movimiento (reserva_id, producto_id, accion),
  CONSTRAINT fk_sistema_reserva FOREIGN KEY (reserva_id, producto_id)
    REFERENCES reservas_stock_items(reserva_id, producto_id)
) ENGINE=InnoDB;
