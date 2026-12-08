-- CANDIDATA NO EJECUTADA. Requiere corte de escritores antiguos y resolución
-- manual de intentos históricos antes de habilitar cualquier flujo nuevo.
USE basicmarket_pedidos_mvp;
CREATE TABLE rf03_compra_carrito_activa (
  cliente_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  UNIQUE KEY uq_rf03_compra_pedido (pedido_id),
  CONSTRAINT fk_rf03_compra_carrito FOREIGN KEY (cliente_id) REFERENCES carritos(cliente_id),
  CONSTRAINT fk_rf03_compra_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
) ENGINE=InnoDB;

-- Evidencia durable de una limpieza aplicada; no reconstruye históricos.
CREATE TABLE rf03_limpiezas_carrito (
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  reserva_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cliente_id BIGINT UNSIGNED NOT NULL,
  aplicada_en DATETIME(6) NOT NULL,
  UNIQUE KEY uq_rf03_limpieza_reserva (reserva_id),
  CONSTRAINT fk_rf03_limpieza_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id),
  CONSTRAINT fk_rf03_limpieza_reserva FOREIGN KEY (reserva_id) REFERENCES intentos_reserva(reserva_id),
  CONSTRAINT fk_rf03_limpieza_carrito FOREIGN KEY (cliente_id) REFERENCES carritos(cliente_id)
) ENGINE=InnoDB;
