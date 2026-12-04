-- CANDIDATO derivado de 004 comentada; NO EJECUTAR sin autorizacion.
-- Sin triggers ni purga; no demuestra irreversibilidad o atomicidad entre filas.
CREATE TABLE intentos_autenticacion (
  solicitud_id BINARY(16) NOT NULL,
  ambito VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_version SMALLINT UNSIGNED NOT NULL, clave_hmac BINARY(32) NOT NULL,
  reservada_en DATETIME(6) NOT NULL, vence_en DATETIME(6) NOT NULL,
  estado VARCHAR(9) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, confirmada_en DATETIME(6) NULL,
  PRIMARY KEY (solicitud_id, ambito),
  KEY ix_intento_ventana (ambito, clave_version, clave_hmac, estado, confirmada_en),
  KEY ix_intento_reservas (ambito, clave_version, clave_hmac, estado, vence_en),
  KEY ix_intento_purga (confirmada_en, vence_en),
  CONSTRAINT ck_intento_ambito CHECK (ambito IN ('correo', 'ip')),
  CONSTRAINT ck_intento_version CHECK (clave_version > 0),
  CONSTRAINT ck_intento_estado CHECK (estado IN ('pendiente', 'fallido', 'exito')),
  CONSTRAINT ck_intento_ttl CHECK (vence_en > reservada_en AND vence_en <= TIMESTAMPADD(SECOND, 30, reservada_en)),
  CONSTRAINT ck_intento_final CHECK ((estado = 'pendiente' AND confirmada_en IS NULL) OR
    (estado IN ('fallido', 'exito') AND confirmada_en IS NOT NULL AND confirmada_en >= reservada_en AND confirmada_en < vence_en))
) ENGINE=InnoDB;
CREATE TABLE intentos_coordinacion (
  ambito VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_version SMALLINT UNSIGNED NOT NULL, clave_hmac BINARY(32) NOT NULL,
  actualizada_en DATETIME(6) NOT NULL, PRIMARY KEY (ambito, clave_version, clave_hmac),
  KEY ix_coordinacion_purga (actualizada_en),
  CONSTRAINT ck_coordinacion_ambito CHECK (ambito IN ('correo', 'ip')),
  CONSTRAINT ck_coordinacion_version CHECK (clave_version > 0)
) ENGINE=InnoDB;
