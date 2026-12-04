-- Revisar RUNBOOK; guardia parametrizada en misma sesión y estado esperado antes de ejecutar.
-- Barrera de uso accidental: solo el ejecutor debe establecer estas variables.
SET @bm_barrera = IF(@bm_etapa = '000' AND @bm_guardia_conn = CONNECTION_ID(), 'DO 1', 'BARRERA EJECUTOR REQUERIDO');
PREPARE bm_barrera FROM @bm_barrera;
EXECUTE bm_barrera;
DEALLOCATE PREPARE bm_barrera;
CREATE TABLE versiones_esquema (
  version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  estado ENUM('en_progreso','aplicada','fallida') NOT NULL,
  checksum_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  iniciada_en DATETIME(6) NOT NULL,
  finalizada_en DATETIME(6) NULL,
  PRIMARY KEY (version),
  CONSTRAINT ck_version_checksum CHECK (REGEXP_LIKE(checksum_sha256, '^[0-9a-fA-F]{64}$', 'c')),
  CONSTRAINT ck_version_fechas CHECK (finalizada_en IS NULL OR finalizada_en >= iniciada_en),
  CONSTRAINT ck_version_estado CHECK (
    (estado = 'en_progreso' AND finalizada_en IS NULL) OR
    (estado IN ('aplicada', 'fallida') AND finalizada_en IS NOT NULL)
  )
) ENGINE=InnoDB;
