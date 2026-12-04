-- Solo base aislada de pruebas creada manualmente; DDL no transaccional.
-- Ejecutar con cliente mysql sin --force; detener ante cualquier error.
USE basicmarket_autenticacion_test;

-- Fallar antes del primer CREATE si hay objetos, incluso vistas, rutinas o eventos.
-- Una sentencia preparada intencionadamente inválida provoca error en ese caso.
SET @vacio = (SELECT COUNT(*) FROM information_schema.tables
  WHERE table_schema = 'basicmarket_autenticacion_test')
  + (SELECT COUNT(*) FROM information_schema.routines
  WHERE routine_schema = 'basicmarket_autenticacion_test')
  + (SELECT COUNT(*) FROM information_schema.events
  WHERE event_schema = 'basicmarket_autenticacion_test');
SET @guardia = IF(@vacio = 0, 'SELECT ''BASE_VACIA'' AS resultado',
  'BASE DE PRUEBA NO VACIA: DETENER');
PREPARE comprobacion FROM @guardia;
EXECUTE comprobacion;
DEALLOCATE PREPARE comprobacion;

CREATE TABLE roles (
  id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  codigo VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_roles_codigo (codigo)
) ENGINE=InnoDB;

CREATE TABLE usuarios (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  rol_id SMALLINT UNSIGNED NOT NULL,
  nombre VARCHAR(100) NOT NULL,
  apellido VARCHAR(100) NOT NULL,
  correo_normalizado VARCHAR(254) NOT NULL,
  telefono VARCHAR(32) NOT NULL,
  correo_verificado_en DATETIME(6) NULL,
  habilitado BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL,
  actualizado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_usuarios_correo (correo_normalizado),
  KEY ix_usuarios_rol (rol_id),
  CONSTRAINT fk_usuario_rol FOREIGN KEY (rol_id) REFERENCES roles(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_usuario_habilitado CHECK (habilitado IN (0, 1)),
  CONSTRAINT ck_usuario_fechas CHECK (actualizado_en >= creado_en)
) ENGINE=InnoDB;

CREATE TABLE credenciales (
  usuario_id BIGINT UNSIGNED NOT NULL,
  hash_bcrypt VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cambiado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (usuario_id),
  CONSTRAINT fk_credencial_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE verificaciones_email (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id BIGINT UNSIGNED NOT NULL,
  codigo_hmac BINARY(32) NOT NULL,
  clave_hmac_version SMALLINT UNSIGNED NOT NULL,
  intentos_fallidos TINYINT UNSIGNED NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL,
  expira_en DATETIME(6) NOT NULL,
  consumido_en DATETIME(6) NULL,
  invalidado_en DATETIME(6) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_verificacion_id_usuario (id, usuario_id),
  KEY ix_verificacion_usuario_fecha (usuario_id, creado_en),
  KEY ix_verificacion_expira (expira_en),
  CONSTRAINT fk_verificacion_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_verificacion_intentos CHECK (intentos_fallidos <= 5),
  CONSTRAINT ck_verificacion_vigencia CHECK (expira_en > creado_en),
  CONSTRAINT ck_verificacion_consumo CHECK (consumido_en IS NULL OR consumido_en >= creado_en),
  CONSTRAINT ck_verificacion_invalidacion CHECK (invalidado_en IS NULL OR invalidado_en >= creado_en),
  CONSTRAINT ck_verificacion_estado CHECK (consumido_en IS NULL OR invalidado_en IS NULL)
) ENGINE=InnoDB;

CREATE TABLE envios_verificacion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id BIGINT UNSIGNED NOT NULL,
  verificacion_id BIGINT UNSIGNED NOT NULL,
  solicitado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_envio_verificacion (verificacion_id),
  KEY ix_envios_usuario_fecha (usuario_id, solicitado_en),
  KEY ix_envios_verificacion_usuario (verificacion_id, usuario_id),
  CONSTRAINT fk_envio_verificacion_usuario FOREIGN KEY (verificacion_id, usuario_id)
    REFERENCES verificaciones_email(id, usuario_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE sesiones (
  id BINARY(16) NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  creada_en DATETIME(6) NOT NULL,
  expira_en DATETIME(6) NOT NULL,
  revocada_en DATETIME(6) NULL,
  PRIMARY KEY (id), KEY ix_sesion_usuario (usuario_id),
  KEY ix_sesion_expira (expira_en),
  CONSTRAINT fk_sesion_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_sesion_vigencia CHECK (expira_en > creada_en),
  CONSTRAINT ck_sesion_revocacion CHECK (revocada_en IS NULL OR revocada_en >= creada_en)
) ENGINE=InnoDB;

CREATE TABLE renovaciones_sesion (
  id BINARY(16) NOT NULL,
  sesion_id BINARY(16) NOT NULL,
  secreto_hash BINARY(32) NOT NULL,
  emitida_en DATETIME(6) NOT NULL,
  expira_en DATETIME(6) NOT NULL,
  utilizada_en DATETIME(6) NULL,
  revocada_en DATETIME(6) NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_renovacion_hash (secreto_hash),
  KEY ix_renovacion_sesion (sesion_id, emitida_en),
  KEY ix_renovacion_expira (expira_en),
  CONSTRAINT fk_renovacion_sesion FOREIGN KEY (sesion_id) REFERENCES sesiones(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_renovacion_vigencia CHECK (expira_en > emitida_en),
  CONSTRAINT ck_renovacion_uso CHECK (utilizada_en IS NULL OR utilizada_en >= emitida_en),
  CONSTRAINT ck_renovacion_revocacion CHECK (revocada_en IS NULL OR revocada_en >= emitida_en),
  CONSTRAINT ck_renovacion_uso_vigente CHECK (utilizada_en IS NULL OR utilizada_en < expira_en)
) ENGINE=InnoDB;

CREATE TABLE recuperaciones_contrasena (
  id BINARY(16) NOT NULL,
  usuario_id BIGINT UNSIGNED NOT NULL,
  secreto_hmac BINARY(32) NOT NULL,
  clave_hmac_version SMALLINT UNSIGNED NOT NULL,
  intentos_fallidos TINYINT UNSIGNED NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL,
  expira_en DATETIME(6) NOT NULL,
  consumido_en DATETIME(6) NULL,
  invalidado_en DATETIME(6) NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_recuperacion_id_usuario (id, usuario_id),
  KEY ix_recuperacion_usuario (usuario_id, creado_en),
  KEY ix_recuperacion_expira (expira_en),
  CONSTRAINT fk_recuperacion_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_recuperacion_intentos CHECK (intentos_fallidos <= 5),
  CONSTRAINT ck_recuperacion_vigencia CHECK (expira_en > creado_en),
  CONSTRAINT ck_recuperacion_consumo CHECK (consumido_en IS NULL OR consumido_en >= creado_en),
  CONSTRAINT ck_recuperacion_invalidacion CHECK (invalidado_en IS NULL OR invalidado_en >= creado_en),
  CONSTRAINT ck_recuperacion_estado CHECK (consumido_en IS NULL OR invalidado_en IS NULL)
) ENGINE=InnoDB;

CREATE TABLE envios_recuperacion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id BIGINT UNSIGNED NOT NULL,
  recuperacion_id BINARY(16) NOT NULL,
  solicitado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_envio_recuperacion (recuperacion_id),
  KEY ix_envios_recuperacion_usuario_fecha (usuario_id, solicitado_en),
  KEY ix_envios_recuperacion_id_usuario (recuperacion_id, usuario_id),
  CONSTRAINT fk_envio_recuperacion_usuario FOREIGN KEY (recuperacion_id, usuario_id)
    REFERENCES recuperaciones_contrasena(id, usuario_id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE auditoria_autenticacion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_usuario_id BIGINT UNSIGNED NULL,
  sujeto_usuario_id BIGINT UNSIGNED NULL,
  accion VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  resultado VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(255) NULL,
  correlacion_id BINARY(16) NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_auditoria_actor_fecha (actor_usuario_id, ocurrido_en),
  KEY ix_auditoria_sujeto_fecha (sujeto_usuario_id, ocurrido_en),
  KEY ix_auditoria_fecha (ocurrido_en), KEY ix_auditoria_correlacion (correlacion_id),
  CONSTRAINT fk_auditoria_actor FOREIGN KEY (actor_usuario_id) REFERENCES usuarios(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_auditoria_sujeto FOREIGN KEY (sujeto_usuario_id) REFERENCES usuarios(id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;
