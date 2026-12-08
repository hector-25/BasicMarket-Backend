-- CANDIDATO NO EJECUTADO. Requiere revisión humana y respaldo.
-- No activa rutas, reservas ni aprobación. La vigencia la aporta el llamador.
USE basicmarket_pedidos_mvp;
CREATE TABLE rf03_cotizaciones_cliente (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  cliente_id BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  vigente_hasta DATETIME(3) NOT NULL,
  snapshot JSON NOT NULL,
  creada_en DATETIME(6) NOT NULL,
  KEY idx_rf03_cotizacion_dueno (cliente_id, id)
) ENGINE=InnoDB;
