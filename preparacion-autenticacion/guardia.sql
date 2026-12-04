-- Plantilla común: el humano fija en la MISMA sesión, desde fuente independiente,
-- @base_esperada, @usuario_esperado, @uuid_esperado, @puerto_esperado,
-- @version_esperada y @fase_esperada; nunca se asignan valores aquí.
-- Plantilla: únicamente dentro del lote del ejecutor; no usar SOURCE interactivo.
-- Fases exactas: migracion_final o prueba_aislada. Sin USE ni reconexión.
-- El cliente batch debe detenerse en el primer error y no usar --force.
-- Diseño futuro 004 únicamente: destino basicmarket_auth_sesiones_aislada,
-- MySQL 8.4.13:3307, identidad y UUID aprobados por canal independiente.
-- No añadir aquí SQL efectivo: alteraría las etapas históricas 000/001/002.
-- La comparación simulada aislada no sustituye una guardia SQL validada.
SET @guardia = IF(
  @base_esperada IS NOT NULL AND TRIM(@base_esperada) <> '' AND
  @usuario_esperado IS NOT NULL AND TRIM(@usuario_esperado) <> '' AND
  @uuid_esperado IS NOT NULL AND TRIM(@uuid_esperado) <> '' AND
  @puerto_esperado IS NOT NULL AND @puerto_esperado BETWEEN 1 AND 65535 AND
  @version_esperada IS NOT NULL AND TRIM(@version_esperada) <> '' AND
  @fase_esperada IS NOT NULL AND
  ((BINARY @fase_esperada = BINARY 'migracion_final' AND BINARY @base_esperada = BINARY 'basicmarket_autenticacion') OR
   (BINARY @fase_esperada = BINARY 'prueba_aislada' AND BINARY @base_esperada = BINARY 'basicmarket_auth_permisos_aislada')) AND
  BINARY DATABASE() = BINARY @base_esperada AND
  BINARY CURRENT_USER() = BINARY @usuario_esperado AND
  BINARY @@server_uuid = BINARY @uuid_esperado AND
  @@port = @puerto_esperado AND BINARY VERSION() = BINARY @version_esperada AND
  CAST(VERSION() AS CHAR CHARACTER SET utf8mb4) REGEXP '^8[.]4[.][0-9]+' AND
  VERSION() NOT LIKE '%MariaDB%' AND @@version_comment NOT LIKE '%MariaDB%',
  'SELECT DATABASE() AS base_actual, CURRENT_USER() AS identidad, @@server_uuid AS uuid_servidor, @@port AS puerto, VERSION() AS version_motor',
  'GUARDIA FALLIDA DETENER INMEDIATAMENTE');
PREPARE comprobacion FROM @guardia;
EXECUTE comprobacion;
DEALLOCATE PREPARE comprobacion;

-- INICIO GUARDIA 004 PROPUESTA: TODO COMENTADO, NO EJECUTAR NI DESCOMENTAR.
-- No se concatena a las etapas anteriores ni al ejecutor. El SQL efectivo de
-- arriba no acepta este destino; la siguiente propuesta requiere una futura
-- integración y autorización independientes y revisión de sintaxis MySQL real.
-- Variables @base_004, @usuario_004, @uuid_004, @puerto_004, @version_004 y
-- @sha256_000, @sha256_001, @sha256_002 se obtendrían por canal independiente,
-- nunca de la base inspeccionada. No se asignan valores en esta plantilla.
-- Los hashes son los SHA-256 aprobados de los archivos; el futuro ejecutor debe
-- calcularlos sobre los bytes y compararlos externamente. 000 es inicialización:
-- no se exige fila; si existe solo se acepta aplicada con hash 000 aprobado.
-- Requisito externo indispensable: examinar estructura COMPLETA de 000 y demás
-- tablas, incluyendo SHOW CREATE, con manifiesto aprobado y visibilidad verificada.
-- Esta propuesta no demuestra dicha estructura, ni visibilidad de metadatos,
-- ni ausencia de DDL concurrente; el recolector actual no acredita visibilidad.
-- Evitar --force y reconexión. Ante error o evidencia incierta detener y revisar.
--
-- SET @guardia_004 = IF(COALESCE((
--   BINARY @base_004 = BINARY 'basicmarket_auth_sesiones_aislada' AND
--   @usuario_004 IS NOT NULL AND TRIM(@usuario_004) <> '' AND
--   @uuid_004 IS NOT NULL AND TRIM(@uuid_004) <> '' AND
--   @puerto_004 = 3307 AND BINARY @version_004 = BINARY '8.4.13' AND
--   BINARY DATABASE() = BINARY @base_004 AND
--   BINARY CURRENT_USER() = BINARY @usuario_004 AND
--   BINARY @@server_uuid = BINARY @uuid_004 AND @@port = @puerto_004 AND
--   BINARY VERSION() = BINARY @version_004 AND @@version_comment NOT LIKE '%MariaDB%' AND
--   REGEXP_LIKE(@sha256_000, '^[0-9a-f]{64}$', 'c') AND
--   REGEXP_LIKE(@sha256_001, '^[0-9a-f]{64}$', 'c') AND
--   REGEXP_LIKE(@sha256_002, '^[0-9a-f]{64}$', 'c') AND
--   (SELECT COUNT(*) FROM versiones_esquema WHERE BINARY version = BINARY '001'
--      AND BINARY estado = BINARY 'aplicada' AND BINARY checksum_sha256 = BINARY @sha256_001) = 1 AND
--   (SELECT COUNT(*) FROM versiones_esquema WHERE BINARY version = BINARY '002'
--      AND BINARY estado = BINARY 'aplicada' AND BINARY checksum_sha256 = BINARY @sha256_002) = 1 AND
--   (SELECT COUNT(*) FROM versiones_esquema WHERE BINARY version = BINARY '000'
--      AND BINARY estado = BINARY 'aplicada' AND BINARY checksum_sha256 = BINARY @sha256_000) =
--   (SELECT COUNT(*) FROM versiones_esquema WHERE BINARY version = BINARY '000') AND
--   (SELECT COUNT(*) FROM versiones_esquema WHERE BINARY version IN (BINARY '003', BINARY '004')) = 0 AND
--   (SELECT COUNT(*) FROM versiones_esquema) = 2 +
--     (SELECT COUNT(*) FROM versiones_esquema WHERE BINARY version = BINARY '000') AND
--   (SELECT COUNT(*) FROM roles) = 4 AND
--   (SELECT COUNT(DISTINCT BINARY codigo) FROM roles WHERE BINARY codigo IN
--     (BINARY 'cliente', BINARY 'cajero', BINARY 'repartidor', BINARY 'administrador')) = 4 AND
--   (SELECT COUNT(*) FROM information_schema.TABLES WHERE BINARY TABLE_SCHEMA = BINARY DATABASE()
--     AND BINARY TABLE_NAME IN (BINARY 'intentos_autenticacion', BINARY 'intentos_coordinacion')) = 0 AND
--   (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE BINARY TRIGGER_SCHEMA = BINARY DATABASE()) = 0 AND
--   (SELECT COUNT(*) FROM information_schema.ROUTINES WHERE BINARY ROUTINE_SCHEMA = BINARY DATABASE()) = 0 AND
--   (SELECT COUNT(*) FROM information_schema.EVENTS WHERE BINARY EVENT_SCHEMA = BINARY DATABASE()) = 0
-- ), 0), 'DO 1', 'GUARDIA 004 FALLIDA DETENER INMEDIATAMENTE');
-- PREPARE comprobacion_004 FROM @guardia_004;
-- EXECUTE comprobacion_004;
-- DEALLOCATE PREPARE comprobacion_004;
--
-- Cero triggers y rutinas es deliberadamente más restrictivo que solo los
-- candidatos de 004: bu_intentos_irreversibles, bu_sesiones_irreversibles,
-- bu_renovaciones_irreversibles, purgar_intento y candidatos_purga. Cualquier
-- otro objeto de estas clases también bloquea; no prueba visibilidad completa.
-- Bloquea cualquier registro 003 o 004, no solo aplicado: sin reconciliación
-- humana no se puede distinguir una ejecución parcial. No registra ninguno.
-- FIN GUARDIA 004 PROPUESTA.
