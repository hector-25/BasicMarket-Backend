-- BASICMARKET MVP - RF-01
-- PASO 3: permisos minimos. NO crea cuentas; las cuentas se crean manualmente
-- en COMANDOS-CMD.md con contrasenas elegidas por el operador (nunca en el repo).
--
-- Identidades separadas:
--   bm_auth_app        -> login interno, sesiones, verificacion, recuperacion, auditoria.
--   bm_auth_registro   -> solo alta de clientes (trigger impide otro rol).
--   bm_auth_provision  -> alta manual de administrador/cajero inicial.
--
-- Ajustar el host si la conexion local se resuelve como 'localhost'.
-- Revisar SHOW GRANTS del usuario antes y despues; no reutilizar cuentas con
-- privilegios heredados.

USE `basicmarket_autenticacion_mvp`;

-- ---------------------------------------------------------------------------
-- Aplicacion interna (login, sesiones, verificacion, recuperacion, auditoria)
-- ---------------------------------------------------------------------------
GRANT SELECT (id, codigo) ON `basicmarket_autenticacion_mvp`.roles TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (id, rol_id, correo_normalizado, habilitado, correo_verificado_en),
      UPDATE (correo_verificado_en, habilitado, actualizado_en)
  ON `basicmarket_autenticacion_mvp`.usuarios TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (usuario_id, hash_bcrypt, cambiado_en),
      UPDATE (hash_bcrypt, cambiado_en)
  ON `basicmarket_autenticacion_mvp`.credenciales TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (id, usuario_id, creada_en, expira_en, revocada_en),
      INSERT (id, usuario_id, creada_en, expira_en),
      UPDATE (revocada_en)
  ON `basicmarket_autenticacion_mvp`.sesiones TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (id, sesion_id, secreto_hash, emitida_en, expira_en, utilizada_en, revocada_en),
      INSERT (id, sesion_id, secreto_hash, emitida_en, expira_en),
      UPDATE (utilizada_en, revocada_en)
  ON `basicmarket_autenticacion_mvp`.renovaciones_sesion TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (id, usuario_id, codigo_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en, consumido_en, invalidado_en),
      INSERT (usuario_id, codigo_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en),
      UPDATE (intentos_fallidos, consumido_en, invalidado_en)
  ON `basicmarket_autenticacion_mvp`.verificaciones_email TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT,
      INSERT (usuario_id, verificacion_id, solicitado_en)
  ON `basicmarket_autenticacion_mvp`.envios_verificacion TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (id, usuario_id, secreto_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en, consumido_en, invalidado_en),
      INSERT (id, usuario_id, secreto_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en),
      UPDATE (intentos_fallidos, consumido_en, invalidado_en)
  ON `basicmarket_autenticacion_mvp`.recuperaciones_contrasena TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT,
      INSERT (usuario_id, recuperacion_id, solicitado_en)
  ON `basicmarket_autenticacion_mvp`.envios_recuperacion TO 'bm_auth_app'@'127.0.0.1';
GRANT INSERT (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
  ON `basicmarket_autenticacion_mvp`.auditoria_autenticacion TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT, INSERT (clave_hash, ocurrido_en), DELETE
  ON `basicmarket_autenticacion_mvp`.intentos_login TO 'bm_auth_app'@'127.0.0.1';
-- Candidatos para el coordinador transaccional; validar FOR UPDATE con MySQL real.
GRANT SELECT (ambito, clave_version, clave_hmac, actualizada_en),
      INSERT (ambito, clave_version, clave_hmac, actualizada_en), UPDATE (actualizada_en)
  ON `basicmarket_autenticacion_mvp`.intentos_coordinacion TO 'bm_auth_app'@'127.0.0.1';
GRANT SELECT (solicitud_id, ambito, clave_version, clave_hmac, reservada_en, vence_en, estado, confirmada_en),
      INSERT (solicitud_id, ambito, clave_version, clave_hmac, reservada_en, vence_en, estado, confirmada_en),
      UPDATE (estado, confirmada_en)
  ON `basicmarket_autenticacion_mvp`.intentos_autenticacion TO 'bm_auth_app'@'127.0.0.1';

-- ---------------------------------------------------------------------------
-- Registro publico: solo alta de clientes. Sin UPDATE ni DELETE.
-- El trigger `trg_usuarios_registro_solo_cliente` bloquea roles distintos.
-- ---------------------------------------------------------------------------
GRANT SELECT (id, codigo) ON `basicmarket_autenticacion_mvp`.roles TO 'bm_auth_registro'@'127.0.0.1';
GRANT SELECT (id, correo_normalizado),
      INSERT (rol_id, nombre, apellido, correo_normalizado, telefono, correo_verificado_en, habilitado, creado_en, actualizado_en)
  ON `basicmarket_autenticacion_mvp`.usuarios TO 'bm_auth_registro'@'127.0.0.1';
GRANT INSERT (usuario_id, hash_bcrypt, cambiado_en)
  ON `basicmarket_autenticacion_mvp`.credenciales TO 'bm_auth_registro'@'127.0.0.1';
GRANT INSERT (usuario_id, codigo_hmac, clave_hmac_version, intentos_fallidos, creado_en, expira_en)
  ON `basicmarket_autenticacion_mvp`.verificaciones_email TO 'bm_auth_registro'@'127.0.0.1';
GRANT INSERT (usuario_id, verificacion_id, solicitado_en)
  ON `basicmarket_autenticacion_mvp`.envios_verificacion TO 'bm_auth_registro'@'127.0.0.1';
GRANT INSERT (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
  ON `basicmarket_autenticacion_mvp`.auditoria_autenticacion TO 'bm_auth_registro'@'127.0.0.1';

-- ---------------------------------------------------------------------------
-- Aprovisionamiento manual del personal inicial (script crear-personal.js).
-- No se usa en la aplicacion en ejecucion.
-- ---------------------------------------------------------------------------
GRANT SELECT (id, codigo) ON `basicmarket_autenticacion_mvp`.roles TO 'bm_auth_provision'@'127.0.0.1';
GRANT SELECT (id, correo_normalizado),
      INSERT (rol_id, nombre, apellido, correo_normalizado, telefono, correo_verificado_en, habilitado, creado_en, actualizado_en),
      UPDATE (habilitado, actualizado_en)
  ON `basicmarket_autenticacion_mvp`.usuarios TO 'bm_auth_provision'@'127.0.0.1';
GRANT SELECT (usuario_id), INSERT (usuario_id, hash_bcrypt, cambiado_en),
      UPDATE (hash_bcrypt, cambiado_en)
  ON `basicmarket_autenticacion_mvp`.credenciales TO 'bm_auth_provision'@'127.0.0.1';
GRANT INSERT (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
  ON `basicmarket_autenticacion_mvp`.auditoria_autenticacion TO 'bm_auth_provision'@'127.0.0.1';

-- Los GRANT se aplican de inmediato; no se ejecuta FLUSH PRIVILEGES.

-- Verificacion manual (repetir para cada cuenta):
-- SHOW GRANTS FOR 'bm_auth_app'@'127.0.0.1';
-- SHOW GRANTS FOR 'bm_auth_registro'@'127.0.0.1';
-- SHOW GRANTS FOR 'bm_auth_provision'@'127.0.0.1';
-- Prueba negativa esperada con bm_auth_registro:
--   INSERT INTO usuarios (...) VALUES (... rol administrador ...);  -> ERROR 1644
