-- CANDIDATO: revisión, respaldo y autorización humana antes de ejecutar.
-- No incluye datos comerciales ficticios; la primera lectura informa que la
-- configuración está pendiente hasta que el administrador complete los campos.
USE basicmarket_pedidos_mvp;
ALTER TABLE configuracion_pedidos
  ADD COLUMN nombre_comercial VARCHAR(150) NULL,
  ADD COLUMN direccion VARCHAR(500) NULL,
  ADD COLUMN telefono VARCHAR(40) NULL,
  ADD COLUMN horarios VARCHAR(500) NULL;
CREATE TABLE auditoria_configuracion_tienda (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  anterior JSON NOT NULL,
  nueva JSON NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  KEY ix_config_tienda_actor_fecha (actor_id, ocurrido_en)
) ENGINE=InnoDB;
-- Revisar privilegios existentes y conceder manualmente solo lo necesario:
-- GRANT SELECT, UPDATE (nombre_comercial,direccion,telefono,horarios,tarifa_domicilio_centavos) ON basicmarket_pedidos_mvp.configuracion_pedidos TO 'bm_pedidos_app'@'127.0.0.1';
-- GRANT INSERT ON basicmarket_pedidos_mvp.auditoria_configuracion_tienda TO 'bm_pedidos_app'@'127.0.0.1';
-- Requiere también INSERT en auditoria_configuracion_pedidos (007/006).
