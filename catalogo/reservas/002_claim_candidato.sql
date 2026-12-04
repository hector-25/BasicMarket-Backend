-- CANDIDATO MANUAL, NO EJECUTADO. Requiere 001_candidato.sql revisado.
-- No crea cuentas ni permisos. La fila pendiente nunca debe confirmarse.
CREATE TABLE reservas_stock_claims (
  id VARBINARY(128) NOT NULL PRIMARY KEY,
  contenido_hash BINARY(32) NOT NULL,
  resultado JSON NULL
) ENGINE=InnoDB;
