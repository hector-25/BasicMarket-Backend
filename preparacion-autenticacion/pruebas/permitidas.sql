-- NO EJECUTADO. Solo ensayo aislado expresamente autorizado, nunca producción.
-- Antes: inspección y auditor independiente, fixture ausente y 11 tablas InnoDB.
-- Guardia parametrizada en la MISMA sesión; cliente que detenga al primer error,
-- sin --force ni SOURCE interactivo. El ejecutor actual NO ejecuta esta prueba.
-- Cada SELECT *_esperado_1 debe dar 1: si da otro valor detener y ROLLBACK.
-- Todo se revierte; el auditor comprueba las 11 tablas, roles y versiones.

-- Protección adicional, no sustituye guardia ni revisión humana de privilegios.
SET @prueba_precondicion = IF(
  BINARY @fase_esperada = BINARY 'prueba_aislada' AND
  BINARY @base_esperada = BINARY 'basicmarket_auth_permisos_aislada' AND
  BINARY DATABASE() = BINARY @base_esperada AND
  @usuario_esperado IS NOT NULL AND BINARY CURRENT_USER() = BINARY @usuario_esperado AND
  @uuid_esperado IS NOT NULL AND BINARY @@server_uuid = BINARY @uuid_esperado AND
  @puerto_esperado IS NOT NULL AND @@port = @puerto_esperado AND
  @version_esperada IS NOT NULL AND BINARY VERSION() = BINARY @version_esperada AND
  VERSION() REGEXP '^8[.]4[.][0-9]+' AND
  @@SESSION.autocommit = 1 AND @@SESSION.foreign_key_checks = 1 AND @@SESSION.unique_checks = 1 AND
  FIND_IN_SET('STRICT_TRANS_TABLES', @@SESSION.sql_mode) > 0 AND
  (SELECT COUNT(*) FROM roles) = 4 AND
  (SELECT COUNT(*) FROM roles WHERE codigo IN ('cliente','cajero','repartidor','administrador')) = 4,
  'DO 1', 'PRECONDICION DE PRUEBA FALLIDA');
PREPARE prueba_precondicion FROM @prueba_precondicion;
EXECUTE prueba_precondicion;
DEALLOCATE PREPARE prueba_precondicion;
START TRANSACTION;
SELECT COUNT(*) AS rol_cliente_esperado_1 FROM roles WHERE codigo='cliente';
SELECT id INTO @rol FROM roles WHERE codigo='cliente';

INSERT INTO usuarios (rol_id,nombre,apellido,correo_normalizado,telefono,creado_en,actualizado_en)
VALUES (@rol,'Ejemplo','Prueba','fixture@example.invalid','000','2026-01-01 00:00:00','2026-01-01 00:00:00');
SELECT ROW_COUNT() AS usuario_insertado_esperado_1;
SET @usuario = LAST_INSERT_ID();
SELECT COUNT(*) AS usuario_valores_esperado_1 FROM usuarios WHERE id=@usuario AND rol_id=@rol AND nombre='Ejemplo' AND apellido='Prueba' AND correo_normalizado='fixture@example.invalid' AND telefono='000' AND creado_en='2026-01-01 00:00:00' AND actualizado_en='2026-01-01 00:00:00';
INSERT INTO credenciales (usuario_id,hash_bcrypt,cambiado_en) VALUES (@usuario,REPEAT('x',60),'2026-01-01 00:00:00');
SELECT ROW_COUNT() AS credencial_insertada_esperado_1;
SELECT COUNT(*) AS credencial_valores_esperado_1 FROM credenciales WHERE usuario_id=@usuario AND hash_bcrypt=REPEAT('x',60) AND cambiado_en='2026-01-01 00:00:00';

UPDATE usuarios SET nombre='Ejemplo2' WHERE id=@usuario;
SELECT ROW_COUNT() AS nombre_actualizado_esperado_1;
SELECT COUNT(*) AS nombre_valor_esperado_1 FROM usuarios WHERE id=@usuario AND nombre='Ejemplo2';
UPDATE usuarios SET apellido='Prueba2' WHERE id=@usuario;
SELECT ROW_COUNT() AS apellido_actualizado_esperado_1;
SELECT COUNT(*) AS apellido_valor_esperado_1 FROM usuarios WHERE id=@usuario AND apellido='Prueba2';
UPDATE usuarios SET correo_normalizado='fixture2@example.invalid' WHERE id=@usuario;
SELECT ROW_COUNT() AS correo_actualizado_esperado_1;
SELECT COUNT(*) AS correo_valor_esperado_1 FROM usuarios WHERE id=@usuario AND correo_normalizado='fixture2@example.invalid';
UPDATE usuarios SET telefono='001' WHERE id=@usuario;
SELECT ROW_COUNT() AS telefono_actualizado_esperado_1;
SELECT COUNT(*) AS telefono_valor_esperado_1 FROM usuarios WHERE id=@usuario AND telefono='001';
UPDATE usuarios SET correo_verificado_en='2026-01-01 00:01:00' WHERE id=@usuario;
SELECT ROW_COUNT() AS verificado_actualizado_esperado_1;
SELECT COUNT(*) AS verificado_valor_esperado_1 FROM usuarios WHERE id=@usuario AND correo_verificado_en='2026-01-01 00:01:00';
UPDATE usuarios SET actualizado_en='2026-01-01 00:02:00' WHERE id=@usuario;
SELECT ROW_COUNT() AS fecha_usuario_actualizada_esperado_1;
SELECT COUNT(*) AS fecha_usuario_valor_esperado_1 FROM usuarios WHERE id=@usuario AND actualizado_en='2026-01-01 00:02:00';
UPDATE credenciales SET hash_bcrypt=REPEAT('y',60) WHERE usuario_id=@usuario;
SELECT ROW_COUNT() AS hash_actualizado_esperado_1;
SELECT COUNT(*) AS hash_valor_esperado_1 FROM credenciales WHERE usuario_id=@usuario AND hash_bcrypt=REPEAT('y',60);
UPDATE credenciales SET cambiado_en='2026-01-01 00:02:00' WHERE usuario_id=@usuario;
SELECT ROW_COUNT() AS cambio_actualizado_esperado_1;
SELECT COUNT(*) AS cambio_valor_esperado_1 FROM credenciales WHERE usuario_id=@usuario AND cambiado_en='2026-01-01 00:02:00';

INSERT INTO verificaciones_email (usuario_id,codigo_hmac,clave_hmac_version,creado_en,expira_en) VALUES (@usuario,UNHEX(REPEAT('00',32)),1,'2026-01-01 00:00:00','2026-01-01 00:15:00');
SELECT ROW_COUNT() AS verificacion_insertada_esperado_1;
SET @verificacion = LAST_INSERT_ID();
SELECT COUNT(*) AS verificacion_valores_esperado_1 FROM verificaciones_email WHERE id=@verificacion AND usuario_id=@usuario AND codigo_hmac=UNHEX(REPEAT('00',32)) AND clave_hmac_version=1 AND creado_en='2026-01-01 00:00:00' AND expira_en='2026-01-01 00:15:00' AND consumido_en IS NULL AND invalidado_en IS NULL;
UPDATE verificaciones_email SET intentos_fallidos=1 WHERE id=@verificacion;
SELECT ROW_COUNT() AS intentos_verificacion_actualizado_esperado_1;
SELECT COUNT(*) AS intentos_verificacion_valor_esperado_1 FROM verificaciones_email WHERE id=@verificacion AND intentos_fallidos=1;
UPDATE verificaciones_email SET consumido_en='2026-01-01 00:01:00' WHERE id=@verificacion;
SELECT ROW_COUNT() AS verificacion_consumida_esperado_1;
SELECT COUNT(*) AS verificacion_consumo_valor_esperado_1 FROM verificaciones_email WHERE id=@verificacion AND consumido_en='2026-01-01 00:01:00' AND invalidado_en IS NULL;
INSERT INTO verificaciones_email (usuario_id,codigo_hmac,clave_hmac_version,creado_en,expira_en) VALUES (@usuario,UNHEX(REPEAT('04',32)),1,'2026-01-01 00:00:00','2026-01-01 00:15:00');
SELECT ROW_COUNT() AS verificacion_otra_insertada_esperado_1;
SET @verificacion_invalidar = LAST_INSERT_ID();
SELECT COUNT(*) AS verificacion_otra_valor_esperado_1 FROM verificaciones_email WHERE id=@verificacion_invalidar AND id<>@verificacion AND usuario_id=@usuario AND codigo_hmac=UNHEX(REPEAT('04',32)) AND clave_hmac_version=1 AND creado_en='2026-01-01 00:00:00' AND expira_en='2026-01-01 00:15:00' AND consumido_en IS NULL AND invalidado_en IS NULL;
UPDATE verificaciones_email SET invalidado_en='2026-01-01 00:02:00' WHERE id=@verificacion_invalidar;
SELECT ROW_COUNT() AS verificacion_invalidada_esperado_1;
SELECT COUNT(*) AS verificacion_invalidada_valor_esperado_1 FROM verificaciones_email WHERE id=@verificacion_invalidar AND consumido_en IS NULL AND invalidado_en='2026-01-01 00:02:00';
INSERT INTO envios_verificacion (usuario_id,verificacion_id,solicitado_en) VALUES (@usuario,@verificacion,'2026-01-01 00:00:00');
SELECT ROW_COUNT() AS envio_verificacion_insertado_esperado_1;
SELECT COUNT(*) AS envio_verificacion_valor_esperado_1 FROM envios_verificacion WHERE usuario_id=@usuario AND verificacion_id=@verificacion AND solicitado_en='2026-01-01 00:00:00';

INSERT INTO sesiones (id,usuario_id,creada_en,expira_en) VALUES (UNHEX(REPEAT('01',16)),@usuario,'2026-01-01 00:00:00','2026-01-01 08:00:00');
SELECT ROW_COUNT() AS sesion_insertada_esperado_1;
SELECT COUNT(*) AS sesion_valores_esperado_1 FROM sesiones WHERE id=UNHEX(REPEAT('01',16)) AND usuario_id=@usuario AND creada_en='2026-01-01 00:00:00' AND expira_en='2026-01-01 08:00:00' AND revocada_en IS NULL;
UPDATE sesiones SET revocada_en='2026-01-01 00:03:00' WHERE id=UNHEX(REPEAT('01',16));
SELECT ROW_COUNT() AS sesion_revocada_esperado_1;
SELECT COUNT(*) AS sesion_revocada_valor_esperado_1 FROM sesiones WHERE id=UNHEX(REPEAT('01',16)) AND revocada_en='2026-01-01 00:03:00';
INSERT INTO renovaciones_sesion (id,sesion_id,secreto_hash,emitida_en,expira_en) VALUES (UNHEX(REPEAT('02',16)),UNHEX(REPEAT('01',16)),UNHEX(REPEAT('02',32)),'2026-01-01 00:00:00','2026-01-01 08:00:00');
SELECT ROW_COUNT() AS renovacion_insertada_esperado_1;
SELECT COUNT(*) AS renovacion_valores_esperado_1 FROM renovaciones_sesion WHERE id=UNHEX(REPEAT('02',16)) AND sesion_id=UNHEX(REPEAT('01',16)) AND secreto_hash=UNHEX(REPEAT('02',32)) AND emitida_en='2026-01-01 00:00:00' AND expira_en='2026-01-01 08:00:00' AND utilizada_en IS NULL AND revocada_en IS NULL;
UPDATE renovaciones_sesion SET revocada_en='2026-01-01 00:03:00' WHERE id=UNHEX(REPEAT('02',16));
SELECT ROW_COUNT() AS renovacion_revocada_esperado_1;
SELECT COUNT(*) AS renovacion_revocada_valor_esperado_1 FROM renovaciones_sesion WHERE id=UNHEX(REPEAT('02',16)) AND revocada_en='2026-01-01 00:03:00';
UPDATE renovaciones_sesion SET utilizada_en='2026-01-01 00:02:00' WHERE id=UNHEX(REPEAT('02',16));
SELECT ROW_COUNT() AS renovacion_utilizada_esperado_1;
SELECT COUNT(*) AS renovacion_utilizada_valor_esperado_1 FROM renovaciones_sesion WHERE id=UNHEX(REPEAT('02',16)) AND utilizada_en='2026-01-01 00:02:00';

INSERT INTO recuperaciones_contrasena (id,usuario_id,secreto_hmac,clave_hmac_version,creado_en,expira_en) VALUES (UNHEX(REPEAT('03',16)),@usuario,UNHEX(REPEAT('03',32)),1,'2026-01-01 00:00:00','2026-01-01 00:15:00');
SELECT ROW_COUNT() AS recuperacion_insertada_esperado_1;
SELECT COUNT(*) AS recuperacion_valores_esperado_1 FROM recuperaciones_contrasena WHERE id=UNHEX(REPEAT('03',16)) AND usuario_id=@usuario AND secreto_hmac=UNHEX(REPEAT('03',32)) AND clave_hmac_version=1 AND creado_en='2026-01-01 00:00:00' AND expira_en='2026-01-01 00:15:00' AND consumido_en IS NULL AND invalidado_en IS NULL;
UPDATE recuperaciones_contrasena SET intentos_fallidos=1 WHERE id=UNHEX(REPEAT('03',16));
SELECT ROW_COUNT() AS intentos_recuperacion_actualizado_esperado_1;
SELECT COUNT(*) AS intentos_recuperacion_valor_esperado_1 FROM recuperaciones_contrasena WHERE id=UNHEX(REPEAT('03',16)) AND intentos_fallidos=1;
UPDATE recuperaciones_contrasena SET consumido_en='2026-01-01 00:01:00' WHERE id=UNHEX(REPEAT('03',16));
SELECT ROW_COUNT() AS recuperacion_consumida_esperado_1;
SELECT COUNT(*) AS recuperacion_consumo_valor_esperado_1 FROM recuperaciones_contrasena WHERE id=UNHEX(REPEAT('03',16)) AND consumido_en='2026-01-01 00:01:00' AND invalidado_en IS NULL;
INSERT INTO recuperaciones_contrasena (id,usuario_id,secreto_hmac,clave_hmac_version,creado_en,expira_en) VALUES (UNHEX(REPEAT('05',16)),@usuario,UNHEX(REPEAT('05',32)),1,'2026-01-01 00:00:00','2026-01-01 00:15:00');
SELECT ROW_COUNT() AS recuperacion_otra_insertada_esperado_1;
SELECT COUNT(*) AS recuperacion_otra_valor_esperado_1 FROM recuperaciones_contrasena WHERE id=UNHEX(REPEAT('05',16)) AND usuario_id=@usuario AND secreto_hmac=UNHEX(REPEAT('05',32)) AND clave_hmac_version=1 AND creado_en='2026-01-01 00:00:00' AND expira_en='2026-01-01 00:15:00' AND consumido_en IS NULL AND invalidado_en IS NULL;
UPDATE recuperaciones_contrasena SET invalidado_en='2026-01-01 00:02:00' WHERE id=UNHEX(REPEAT('05',16));
SELECT ROW_COUNT() AS recuperacion_invalidada_esperado_1;
SELECT COUNT(*) AS recuperacion_invalidada_valor_esperado_1 FROM recuperaciones_contrasena WHERE id=UNHEX(REPEAT('05',16)) AND consumido_en IS NULL AND invalidado_en='2026-01-01 00:02:00';
INSERT INTO envios_recuperacion (usuario_id,recuperacion_id,solicitado_en) VALUES (@usuario,UNHEX(REPEAT('03',16)),'2026-01-01 00:00:00');
SELECT ROW_COUNT() AS envio_recuperacion_insertado_esperado_1;
SELECT COUNT(*) AS envio_recuperacion_valor_esperado_1 FROM envios_recuperacion WHERE usuario_id=@usuario AND recuperacion_id=UNHEX(REPEAT('03',16)) AND solicitado_en='2026-01-01 00:00:00';
-- No hay SELECT de auditoría para la aplicación: solo se comprueba ROW_COUNT.
INSERT INTO auditoria_autenticacion (accion,resultado,ocurrido_en) VALUES ('fixture','prueba','2026-01-01 00:00:00');
SELECT ROW_COUNT() AS auditoria_insertada_esperado_1;
SELECT COUNT(*) AS fixture_esperado_1 FROM usuarios WHERE id=@usuario;
ROLLBACK;
SELECT COUNT(*) AS fixture_esperado_0 FROM usuarios WHERE id=@usuario;
-- Auditor separado: revisar ausencia del fixture en las 11 tablas y que los
-- cuatro roles y las dos versiones aplicadas conservan sus valores iniciales.
