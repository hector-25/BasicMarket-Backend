-- CANDIDATO: revisar y ejecutar únicamente con autorización humana.
CREATE DATABASE basicmarket_pedidos_mvp CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE basicmarket_pedidos_mvp;
CREATE TABLE carritos (
  cliente_id BIGINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=InnoDB;
CREATE TABLE carrito_items (
  cliente_id BIGINT UNSIGNED NOT NULL,
  producto_id BIGINT UNSIGNED NOT NULL,
  cantidad INT NOT NULL,
  PRIMARY KEY (cliente_id, producto_id),
  CONSTRAINT fk_item_carrito FOREIGN KEY (cliente_id) REFERENCES carritos(cliente_id),
  CONSTRAINT ck_item_cantidad CHECK (cantidad > 0)
) ENGINE=InnoDB;
