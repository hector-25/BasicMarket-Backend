-- CANDIDATO NO EJECUTADO. Requiere revisión y autorización humana.
-- La cuenta dedicada solo requiere INSERT en esta tabla; no crear usuarios ni GRANT.
CREATE DATABASE IF NOT EXISTS basicmarket_reportes_mvp CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE basicmarket_reportes_mvp;
CREATE TABLE auditoria_reportes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion ENUM('consultar','exportar') NOT NULL,
  desde DATE NOT NULL,
  hasta DATE NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL,
  KEY ix_auditoria_reportes_actor (actor_id, ocurrido_en)
) ENGINE=InnoDB;
