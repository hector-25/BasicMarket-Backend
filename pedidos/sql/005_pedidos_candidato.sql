-- CANDIDATO NO EJECUTADO. Aplicar solo tras revisión y autorización humana.
USE basicmarket_pedidos_mvp;
CREATE TABLE configuracion_pedidos (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  tarifa_domicilio_centavos BIGINT UNSIGNED NOT NULL,
  CONSTRAINT ck_config_unica CHECK (id = 1)
) ENGINE=InnoDB;
INSERT INTO configuracion_pedidos (id, tarifa_domicilio_centavos) VALUES (1,150);
CREATE TABLE cupones (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  codigo VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  porcentaje TINYINT UNSIGNED NOT NULL,
  activo BOOLEAN NOT NULL,
  inicia_en DATETIME(6) NOT NULL,
  termina_en DATETIME(6) NOT NULL,
  CONSTRAINT ck_cupon_porcentaje CHECK (porcentaje BETWEEN 1 AND 100),
  CONSTRAINT ck_cupon_vigencia CHECK (inicia_en < termina_en)
) ENGINE=InnoDB;
CREATE TABLE pedidos (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  cliente_id BIGINT UNSIGNED NOT NULL,
  clave_idempotencia CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  solicitud_hash BINARY(32) NOT NULL,
  modalidad ENUM('retiro','domicilio') NOT NULL,
  direccion VARCHAR(500) NULL,
  metodo_pago ENUM('tarjeta','transferencia','efectivo') NOT NULL,
  estado ENUM('pendiente_confirmacion','confirmado','en_preparacion','listo_retiro','en_reparto','entregado','cancelado') NOT NULL,
  subtotal_centavos BIGINT UNSIGNED NOT NULL,
  descuento_centavos BIGINT UNSIGNED NOT NULL,
  tarifa_centavos BIGINT UNSIGNED NOT NULL,
  total_centavos BIGINT UNSIGNED NOT NULL,
  creado_en DATETIME(6) NOT NULL,
  UNIQUE KEY uq_pedido_cliente_clave (cliente_id,clave_idempotencia),
  KEY ix_pedido_cliente (cliente_id,creado_en),
  KEY ix_pedido_estado (estado,creado_en)
) ENGINE=InnoDB;
CREATE TABLE pedido_items (
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  producto_id BIGINT UNSIGNED NOT NULL,
  nombre VARCHAR(150) NOT NULL,
  cantidad INT UNSIGNED NOT NULL,
  precio_centavos BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (pedido_id,producto_id),
  CONSTRAINT fk_item_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id),
  CONSTRAINT ck_pedido_cantidad CHECK (cantidad > 0)
) ENGINE=InnoDB;
CREATE TABLE cupon_usos (
  cupon_id BIGINT UNSIGNED NOT NULL,
  cliente_id BIGINT UNSIGNED NOT NULL,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  porcentaje TINYINT UNSIGNED NOT NULL,
  PRIMARY KEY (cupon_id,cliente_id),
  UNIQUE KEY uq_uso_pedido (pedido_id),
  CONSTRAINT fk_uso_cupon FOREIGN KEY (cupon_id) REFERENCES cupones(id),
  CONSTRAINT fk_uso_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
) ENGINE=InnoDB;
CREATE TABLE intentos_reserva (
  reserva_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  estado ENUM('preparado','incierto','reservado','confirmado','liberado','liberacion_pendiente','consumido','rechazado') NOT NULL,
  actualizado_en DATETIME(6) NOT NULL,
  KEY ix_intentos_estado (estado),
  CONSTRAINT fk_intento_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
) ENGINE=InnoDB;
CREATE TABLE historial_pedido (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pedido_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion VARCHAR(40) NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  KEY ix_historial_pedido (pedido_id,id),
  CONSTRAINT fk_historial_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos(id)
) ENGINE=InnoDB;
