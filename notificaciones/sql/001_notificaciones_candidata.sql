-- CANDIDATO NO EJECUTADO. Requiere revisión, respaldo y autorización humana.
-- Base independiente del servicio de Notificaciones. Ningún otro microservicio
-- consulta esta base: Pedidos solo envía eventos por la puerta interna.
CREATE DATABASE basicmarket_notificaciones_mvp CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE basicmarket_notificaciones_mvp;
CREATE TABLE notificaciones (
  clave CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cliente_id BIGINT UNSIGNED NOT NULL,
  evento ENUM('pedido_confirmado','pedido_en_preparacion','pedido_listo_retiro',
    'pedido_en_reparto','pedido_entregado','pedido_cancelado') NOT NULL,
  canal ENUM('email','whatsapp') NOT NULL,
  estado ENUM('pendiente','simulada','fallida') NOT NULL DEFAULT 'pendiente',
  asunto VARCHAR(150) NOT NULL,
  mensaje VARCHAR(500) NOT NULL,
  creada_en DATETIME(6) NOT NULL,
  actualizada_en DATETIME(6) NOT NULL,
  KEY ix_notificacion_cliente (cliente_id,creada_en),
  KEY ix_notificacion_pedido (pedido_id,evento)
) ENGINE=InnoDB;
