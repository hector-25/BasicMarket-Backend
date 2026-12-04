-- BASICMARKET MVP - RF-01
-- PASO 1: estructura. Base vacia y aislada `basicmarket_autenticacion_mvp`.
-- Derivado de las migraciones historicas 001/004. No es una migracion del
-- ejecutor bloqueado: es el esquema funcional del MVP para revision manual.
-- No ejecutar dos veces sin revisar el estado real.

USE `basicmarket_autenticacion_mvp`;

CREATE TABLE roles (
  id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  codigo VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_roles_codigo (codigo)
) ENGINE=InnoDB;

CREATE TABLE usuarios (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, rol_id SMALLINT UNSIGNED NOT NULL,
  nombre VARCHAR(100) NOT NULL, apellido VARCHAR(100) NOT NULL,
  correo_normalizado VARCHAR(254) NOT NULL, telefono VARCHAR(32) NOT NULL,
  correo_verificado_en DATETIME(6) NULL, habilitado BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en DATETIME(6) NOT NULL, actualizado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_usuarios_correo (correo_normalizado), KEY ix_usuarios_rol (rol_id),
  CONSTRAINT fk_usuario_rol FOREIGN KEY (rol_id) REFERENCES roles(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_usuario_habilitado CHECK (habilitado IN (0, 1)),
  CONSTRAINT ck_usuario_fechas CHECK (actualizado_en >= creado_en),
  CONSTRAINT ck_usuario_verificado CHECK (correo_verificado_en IS NULL OR correo_verificado_en >= creado_en)
) ENGINE=InnoDB;

CREATE TABLE credenciales (
  usuario_id BIGINT UNSIGNED NOT NULL, hash_bcrypt VARCHAR(60) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cambiado_en DATETIME(6) NOT NULL, PRIMARY KEY (usuario_id),
  CONSTRAINT fk_credencial_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE verificaciones_email (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, usuario_id BIGINT UNSIGNED NOT NULL,
  codigo_hmac BINARY(32) NOT NULL, clave_hmac_version SMALLINT UNSIGNED NOT NULL,
  intentos_fallidos TINYINT UNSIGNED NOT NULL DEFAULT 0, creado_en DATETIME(6) NOT NULL,
  expira_en DATETIME(6) NOT NULL, consumido_en DATETIME(6) NULL, invalidado_en DATETIME(6) NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_verificacion_id_usuario (id, usuario_id),
  KEY ix_verificacion_usuario_fecha (usuario_id, creado_en), KEY ix_verificacion_expira (expira_en),
  CONSTRAINT fk_verificacion_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_verificacion_intentos CHECK (intentos_fallidos <= 5),
  CONSTRAINT ck_verificacion_vigencia CHECK (expira_en > creado_en AND expira_en <= TIMESTAMPADD(MINUTE, 15, creado_en)),
  CONSTRAINT ck_verificacion_consumo CHECK (consumido_en IS NULL OR (consumido_en >= creado_en AND consumido_en < expira_en)),
  CONSTRAINT ck_verificacion_invalidacion CHECK (invalidado_en IS NULL OR invalidado_en >= creado_en),
  CONSTRAINT ck_verificacion_estado CHECK (consumido_en IS NULL OR invalidado_en IS NULL)
) ENGINE=InnoDB;

CREATE TABLE envios_verificacion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, usuario_id BIGINT UNSIGNED NOT NULL,
  verificacion_id BIGINT UNSIGNED NOT NULL, solicitado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_envio_verificacion (verificacion_id),
  KEY ix_envios_usuario_fecha (usuario_id, solicitado_en), KEY ix_envios_verificacion_usuario (verificacion_id, usuario_id),
  CONSTRAINT fk_envio_verificacion_usuario FOREIGN KEY (verificacion_id, usuario_id) REFERENCES verificaciones_email(id, usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE sesiones (
  id BINARY(16) NOT NULL, usuario_id BIGINT UNSIGNED NOT NULL, creada_en DATETIME(6) NOT NULL,
  expira_en DATETIME(6) NOT NULL, revocada_en DATETIME(6) NULL,
  PRIMARY KEY (id), KEY ix_sesion_usuario (usuario_id), KEY ix_sesion_expira (expira_en),
  CONSTRAINT fk_sesion_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_sesion_vigencia CHECK (expira_en > creada_en AND expira_en <= TIMESTAMPADD(HOUR, 8, creada_en)),
  CONSTRAINT ck_sesion_revocacion CHECK (revocada_en IS NULL OR revocada_en >= creada_en)
) ENGINE=InnoDB;

CREATE TABLE renovaciones_sesion (
  id BINARY(16) NOT NULL, sesion_id BINARY(16) NOT NULL, secreto_hash BINARY(32) NOT NULL,
  emitida_en DATETIME(6) NOT NULL, expira_en DATETIME(6) NOT NULL,
  utilizada_en DATETIME(6) NULL, revocada_en DATETIME(6) NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_renovacion_hash (secreto_hash), KEY ix_renovacion_sesion (sesion_id, emitida_en),
  KEY ix_renovacion_expira (expira_en),
  CONSTRAINT fk_renovacion_sesion FOREIGN KEY (sesion_id) REFERENCES sesiones(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_renovacion_vigencia CHECK (expira_en > emitida_en),
  CONSTRAINT ck_renovacion_uso CHECK (utilizada_en IS NULL OR utilizada_en >= emitida_en),
  CONSTRAINT ck_renovacion_revocacion CHECK (revocada_en IS NULL OR revocada_en >= emitida_en),
  CONSTRAINT ck_renovacion_uso_vigente CHECK (utilizada_en IS NULL OR utilizada_en < expira_en)
) ENGINE=InnoDB;

CREATE TABLE recuperaciones_contrasena (
  id BINARY(16) NOT NULL, usuario_id BIGINT UNSIGNED NOT NULL, secreto_hmac BINARY(32) NOT NULL,
  clave_hmac_version SMALLINT UNSIGNED NOT NULL, intentos_fallidos TINYINT UNSIGNED NOT NULL DEFAULT 0,
  creado_en DATETIME(6) NOT NULL, expira_en DATETIME(6) NOT NULL, consumido_en DATETIME(6) NULL, invalidado_en DATETIME(6) NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_recuperacion_id_usuario (id, usuario_id),
  KEY ix_recuperacion_usuario (usuario_id, creado_en), KEY ix_recuperacion_expira (expira_en),
  CONSTRAINT fk_recuperacion_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_recuperacion_intentos CHECK (intentos_fallidos <= 5),
  CONSTRAINT ck_recuperacion_vigencia CHECK (expira_en > creado_en AND expira_en <= TIMESTAMPADD(MINUTE, 15, creado_en)),
  CONSTRAINT ck_recuperacion_consumo CHECK (consumido_en IS NULL OR (consumido_en >= creado_en AND consumido_en < expira_en)),
  CONSTRAINT ck_recuperacion_invalidacion CHECK (invalidado_en IS NULL OR invalidado_en >= creado_en),
  CONSTRAINT ck_recuperacion_estado CHECK (consumido_en IS NULL OR invalidado_en IS NULL)
) ENGINE=InnoDB;

CREATE TABLE envios_recuperacion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, usuario_id BIGINT UNSIGNED NOT NULL,
  recuperacion_id BINARY(16) NOT NULL, solicitado_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY uq_envio_recuperacion (recuperacion_id),
  KEY ix_envios_recuperacion_usuario_fecha (usuario_id, solicitado_en), KEY ix_envios_recuperacion_id_usuario (recuperacion_id, usuario_id),
  CONSTRAINT fk_envio_recuperacion_usuario FOREIGN KEY (recuperacion_id, usuario_id) REFERENCES recuperaciones_contrasena(id, usuario_id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

CREATE TABLE auditoria_autenticacion (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, actor_usuario_id BIGINT UNSIGNED NULL, sujeto_usuario_id BIGINT UNSIGNED NULL,
  accion VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, resultado VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  motivo VARCHAR(255) NULL, correlacion_id BINARY(16) NULL, ocurrido_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id), KEY ix_auditoria_actor_fecha (actor_usuario_id, ocurrido_en),
  KEY ix_auditoria_sujeto_fecha (sujeto_usuario_id, ocurrido_en), KEY ix_auditoria_fecha (ocurrido_en),
  KEY ix_auditoria_correlacion (correlacion_id),
  CONSTRAINT fk_auditoria_actor FOREIGN KEY (actor_usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_auditoria_sujeto FOREIGN KEY (sujeto_usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB;

-- Intentos de acceso. Sustituye la propuesta transaccional de 004 para el MVP:
-- ventana simple por clave seudonimizada. Sin DELETE global: solo la cuenta de
-- aplicacion puede borrar sus propias filas al acertar la contrasena.
CREATE TABLE intentos_login (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  clave_hash BINARY(32) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_intentos_clave_fecha (clave_hash, ocurrido_en)
) ENGINE=InnoDB;

-- Tablas independientes del MVP para reservas transaccionales de intentos.
-- No ejecutan ni modifican la migración histórica 004 ni su ejecutor.
CREATE TABLE intentos_coordinacion (
  ambito VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_version SMALLINT UNSIGNED NOT NULL, clave_hmac BINARY(32) NOT NULL,
  actualizada_en DATETIME(6) NOT NULL,
  PRIMARY KEY (ambito, clave_version, clave_hmac),
  CONSTRAINT ck_mvp_coordinacion_ambito CHECK (ambito IN ('correo', 'ip')),
  CONSTRAINT ck_mvp_coordinacion_version CHECK (clave_version > 0)
) ENGINE=InnoDB;

CREATE TABLE intentos_autenticacion (
  solicitud_id BINARY(16) NOT NULL,
  ambito VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  clave_version SMALLINT UNSIGNED NOT NULL, clave_hmac BINARY(32) NOT NULL,
  reservada_en DATETIME(6) NOT NULL, vence_en DATETIME(6) NOT NULL,
  estado VARCHAR(9) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, confirmada_en DATETIME(6) NULL,
  PRIMARY KEY (solicitud_id, ambito),
  KEY ix_mvp_intento_ventana (ambito, clave_version, clave_hmac, estado, confirmada_en),
  KEY ix_mvp_intento_reservas (ambito, clave_version, clave_hmac, estado, vence_en),
  CONSTRAINT ck_mvp_intento_ambito CHECK (ambito IN ('correo', 'ip')),
  CONSTRAINT ck_mvp_intento_version CHECK (clave_version > 0),
  CONSTRAINT ck_mvp_intento_estado CHECK (estado IN ('pendiente', 'fallido', 'exito')),
  CONSTRAINT ck_mvp_intento_ttl CHECK (vence_en > reservada_en AND vence_en <= TIMESTAMPADD(SECOND, 30, reservada_en)),
  CONSTRAINT ck_mvp_intento_final CHECK ((estado = 'pendiente' AND confirmada_en IS NULL) OR
    (estado IN ('fallido', 'exito') AND confirmada_en IS NOT NULL AND confirmada_en >= reservada_en AND confirmada_en < vence_en))
) ENGINE=InnoDB;

-- Barrera de base para el registro publico: la identidad `bm_auth_registro`
-- solo puede crear usuarios con rol `cliente`. La validacion en Node no basta.
DELIMITER $$
CREATE TRIGGER trg_usuarios_registro_solo_cliente
BEFORE INSERT ON usuarios
FOR EACH ROW
BEGIN
  DECLARE rol_cliente SMALLINT UNSIGNED DEFAULT NULL;
  IF BINARY SUBSTRING_INDEX(USER(), '@', 1) = BINARY 'bm_auth_registro' THEN
    SELECT id INTO rol_cliente FROM roles WHERE codigo = 'cliente';
    -- Si el rol no existe, la comparacion seria NULL y dejaria pasar la fila.
    -- Se falla cerrado: sin rol cliente conocido no se permite el alta publica.
    IF rol_cliente IS NULL OR NEW.rol_id <> rol_cliente THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Registro publico solo permite rol cliente';
    END IF;
    -- El registro publico no puede autoverificarse ni crear cuentas ya activas
    -- fuera del flujo controlado por el servicio de autenticacion.
    IF NEW.correo_verificado_en IS NOT NULL THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Registro publico no puede verificar el correo';
    END IF;
    IF NEW.habilitado <> TRUE THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Registro publico no puede inhabilitar la cuenta';
    END IF;
  END IF;
END$$

CREATE TRIGGER trg_credenciales_registro_solo_cliente
BEFORE INSERT ON credenciales
FOR EACH ROW
BEGIN
  DECLARE rol_usuario VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL;
  IF BINARY SUBSTRING_INDEX(USER(), '@', 1) = BINARY 'bm_auth_registro' THEN
    SELECT r.codigo INTO rol_usuario
      FROM usuarios u JOIN roles r ON r.id = u.rol_id
      WHERE u.id = NEW.usuario_id;
    IF rol_usuario IS NULL OR rol_usuario <> 'cliente' THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'Registro publico solo puede crear credenciales de cliente';
    END IF;
  END IF;
END$$
DELIMITER ;

-- Verificacion manual de estructura:
-- SHOW TABLES;
-- SHOW CREATE TABLE usuarios;
-- SHOW TRIGGERS;
