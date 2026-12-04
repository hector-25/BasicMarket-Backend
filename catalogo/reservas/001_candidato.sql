-- CANDIDATO NO EJECUTADO. Revisión humana y pruebas MySQL obligatorias.
-- Seleccionar explícitamente la base de Catálogo antes de aplicar.
CREATE TABLE reservas_stock (
  id VARBINARY(128) NOT NULL PRIMARY KEY,
  contenido_hash BINARY(32) NOT NULL,
  metodo ENUM('tarjeta','transferencia','efectivo') NOT NULL,
  estado ENUM('reservada','confirmada','liberada','consumida') NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  creada_en DATETIME(6) NOT NULL,
  vence_en DATETIME(6) NULL,
  resultado JSON NOT NULL,
  INDEX ix_reservas_vencimiento (estado, vence_en, id)
) ENGINE=InnoDB;

CREATE TABLE reservas_stock_items (
  reserva_id VARBINARY(128) NOT NULL,
  producto_id BIGINT UNSIGNED NOT NULL,
  cantidad INT NOT NULL,
  precio DECIMAL(12,2) NOT NULL,
  PRIMARY KEY (reserva_id, producto_id),
  FOREIGN KEY (reserva_id) REFERENCES reservas_stock(id),
  FOREIGN KEY (producto_id) REFERENCES productos(id),
  CHECK (cantidad > 0), CHECK (precio >= 0)
) ENGINE=InnoDB;

-- Historial separado: movimientos.tipo existente no admite reservas.
CREATE TABLE reservas_stock_historial (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  reserva_id VARBINARY(128) NOT NULL,
  producto_id BIGINT UNSIGNED NOT NULL,
  accion ENUM('reservar','liberar','consumir','confirmar') NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  fecha DATETIME(6) NOT NULL,
  UNIQUE KEY uq_reserva_movimiento (reserva_id, producto_id, accion),
  FOREIGN KEY (reserva_id, producto_id) REFERENCES reservas_stock_items(reserva_id, producto_id)
) ENGINE=InnoDB;
