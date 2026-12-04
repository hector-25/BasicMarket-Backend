-- CANDIDATO. No ejecutar sin revisión, respaldo y autorización explícita.
-- Seleccionar manualmente el esquema de Auth correcto.
CREATE TABLE auditoria_usuarios_admin (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  sujeto_id BIGINT UNSIGNED NOT NULL,
  accion VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  anterior JSON NULL,
  nueva JSON NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  KEY ix_auditoria_usuarios_sujeto (sujeto_id,ocurrido_en),
  CONSTRAINT fk_admin_auditoria_actor FOREIGN KEY (actor_id) REFERENCES usuarios(id) ON DELETE RESTRICT,
  CONSTRAINT fk_admin_auditoria_sujeto FOREIGN KEY (sujeto_id) REFERENCES usuarios(id) ON DELETE RESTRICT
) ENGINE=InnoDB;
-- Candidatos comentados. Comparar SHOW GRANTS y validar permisos de bloqueo.
-- GRANT SELECT (id,rol_id,nombre,apellido,correo_normalizado,telefono,habilitado) ON `ESQUEMA_REVISADO`.usuarios TO 'APP_LOGIN'@'HOST_REVISADO';
-- GRANT INSERT (rol_id,nombre,apellido,correo_normalizado,telefono,correo_verificado_en,habilitado,creado_en,actualizado_en), UPDATE (nombre,apellido,telefono,habilitado,actualizado_en) ON `ESQUEMA_REVISADO`.usuarios TO 'APP_LOGIN'@'HOST_REVISADO';
-- GRANT SELECT (id,codigo) ON `ESQUEMA_REVISADO`.roles TO 'APP_LOGIN'@'HOST_REVISADO';
-- GRANT INSERT (usuario_id,hash_bcrypt,cambiado_en) ON `ESQUEMA_REVISADO`.credenciales TO 'APP_LOGIN'@'HOST_REVISADO';
-- GRANT INSERT ON `ESQUEMA_REVISADO`.auditoria_usuarios_admin TO 'APP_LOGIN'@'HOST_REVISADO';
-- Requiere SELECT y UPDATE revocada_en en sesiones y renovaciones_sesion.
-- Verificar requisitos de FOR UPDATE sobre roles con mínimo privilegio; no ampliar automáticamente.
