-- Ejecutar en una conexión independiente, solo tras crear el esquema de prueba.
USE basicmarket_autenticacion_test;
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION';
START TRANSACTION;
INSERT INTO roles (codigo) VALUES ('cliente_prueba');
SET @rol = LAST_INSERT_ID();
INSERT INTO usuarios (rol_id,nombre,apellido,correo_normalizado,telefono,creado_en,actualizado_en)
VALUES (@rol,'Prueba','Ejemplo','fixture@example.invalid','000',
        '2026-01-01 00:00:00','2026-01-01 00:00:00');
SET @usuario = LAST_INSERT_ID();
INSERT INTO verificaciones_email (usuario_id,codigo_hmac,clave_hmac_version,creado_en,expira_en)
VALUES (@usuario,UNHEX(REPEAT('00',32)),1,'2026-01-01 00:00:00','2026-01-01 00:15:00');
SET @verificacion = LAST_INSERT_ID();
INSERT INTO envios_verificacion (usuario_id,verificacion_id,solicitado_en)
VALUES (@usuario,@verificacion,'2026-01-01 00:00:00');
INSERT INTO sesiones (id,usuario_id,creada_en,expira_en)
VALUES (UNHEX(REPEAT('11',16)),@usuario,'2026-01-01 00:00:00','2026-01-01 08:00:00');
INSERT INTO renovaciones_sesion (id,sesion_id,secreto_hash,emitida_en,expira_en)
VALUES (UNHEX(REPEAT('22',16)),UNHEX(REPEAT('11',16)),UNHEX(REPEAT('33',32)),
        '2026-01-01 00:00:00','2026-01-01 08:00:00');
INSERT INTO recuperaciones_contrasena (id,usuario_id,secreto_hmac,clave_hmac_version,creado_en,expira_en)
VALUES (UNHEX(REPEAT('44',16)),@usuario,UNHEX(REPEAT('55',32)),1,
        '2026-01-01 00:00:00','2026-01-01 00:15:00');
INSERT INTO envios_recuperacion (usuario_id,recuperacion_id,solicitado_en)
VALUES (@usuario,UNHEX(REPEAT('44',16)),'2026-01-01 00:00:00');
INSERT INTO auditoria_autenticacion (actor_usuario_id,sujeto_usuario_id,accion,resultado,ocurrido_en)
VALUES (@usuario,@usuario,'PRUEBA','OK','2026-01-01 00:00:00');
-- Valor sintético: no representa un hash bcrypt válido ni una credencial real.
INSERT INTO credenciales (usuario_id,hash_bcrypt,cambiado_en)
VALUES (@usuario,REPEAT('x',60),'2026-01-01 00:00:00');
SELECT 'fixture_relacionado' AS prueba,
  (SELECT COUNT(*) FROM usuarios u JOIN roles r ON r.id=u.rol_id
   JOIN credenciales c ON c.usuario_id=u.id
   JOIN verificaciones_email v ON v.usuario_id=u.id
   JOIN envios_verificacion ev ON ev.usuario_id=u.id AND ev.verificacion_id=v.id
   JOIN sesiones s ON s.usuario_id=u.id
   JOIN renovaciones_sesion rs ON rs.sesion_id=s.id
   JOIN recuperaciones_contrasena rc ON rc.usuario_id=u.id
   JOIN envios_recuperacion er ON er.usuario_id=u.id AND er.recuperacion_id=rc.id
   JOIN auditoria_autenticacion a ON a.sujeto_usuario_id=u.id
   WHERE u.id=@usuario) AS esperado_1;
ROLLBACK;
SELECT 'rollback_fixture' AS prueba,
  (SELECT COUNT(*) FROM usuarios WHERE id=@usuario) +
  (SELECT COUNT(*) FROM roles WHERE id=@rol) +
  (SELECT COUNT(*) FROM sesiones WHERE id=UNHEX(REPEAT('11',16))) +
  (SELECT COUNT(*) FROM recuperaciones_contrasena WHERE id=UNHEX(REPEAT('44',16))) AS esperado_0;
