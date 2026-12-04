-- Candidato manual para una instalación nueva, revisar antes de ejecutar.
CREATE DATABASE basicmarket_catalogo_mvp CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE basicmarket_catalogo_mvp;

CREATE TABLE categorias (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nombre VARCHAR(100) NOT NULL UNIQUE,
  activa BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB;
CREATE TABLE productos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  codigo VARCHAR(80) NOT NULL UNIQUE,
  nombre VARCHAR(150) NOT NULL,
  descripcion VARCHAR(2000) NULL,
  categoria_id BIGINT UNSIGNED NOT NULL,
  precio DECIMAL(12,2) NOT NULL,
  imagen_url VARCHAR(2048) NULL,
  stock_minimo INT NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  registrado_en TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  actualizado_en TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  CONSTRAINT fk_producto_categoria FOREIGN KEY (categoria_id) REFERENCES categorias(id),
  CONSTRAINT ck_precio CHECK (precio >= 0),
  CONSTRAINT ck_minimo CHECK (stock_minimo >= 0)
) ENGINE=InnoDB;
-- Preparación de datos solamente: Auth de clientes y API de favoritos cerrados.
CREATE TABLE favoritos (
  cliente_id BIGINT UNSIGNED NOT NULL,
  producto_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (cliente_id,producto_id),
  CONSTRAINT fk_favorito_producto FOREIGN KEY (producto_id) REFERENCES productos(id)
) ENGINE=InnoDB;
CREATE TABLE inventario (
  producto_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  disponible INT NOT NULL DEFAULT 0,
  reservado INT NOT NULL DEFAULT 0,
  CONSTRAINT fk_inventario_producto FOREIGN KEY (producto_id) REFERENCES productos(id),
  CONSTRAINT ck_disponible CHECK (disponible >= 0),
  CONSTRAINT ck_reservado CHECK (reservado >= 0)
) ENGINE=InnoDB;
CREATE TABLE movimientos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  producto_id BIGINT UNSIGNED NOT NULL,
  tipo ENUM('entrada','salida','ajuste') NOT NULL,
  cantidad INT NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  anterior INT NOT NULL,
  posterior INT NOT NULL,
  fecha TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  INDEX ix_movimientos_producto (producto_id,id),
  CONSTRAINT fk_movimiento_producto FOREIGN KEY (producto_id) REFERENCES productos(id),
  CONSTRAINT ck_cantidad CHECK (cantidad >= 0),
  CONSTRAINT ck_movimiento_stock CHECK (anterior >= 0 AND posterior >= 0)
) ENGINE=InnoDB;
CREATE TABLE auditoria (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion VARCHAR(32) NOT NULL,
  entidad VARCHAR(32) NOT NULL,
  entidad_id BIGINT UNSIGNED NOT NULL,
  antes JSON NULL,
  despues JSON NULL,
  motivo VARCHAR(500) NULL,
  fecha TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  INDEX ix_auditoria_entidad (entidad,entidad_id,id)
) ENGINE=InnoDB;
