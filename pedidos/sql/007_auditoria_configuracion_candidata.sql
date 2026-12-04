-- Candidato, no ejecutado. Revisar con los demás scripts antes de aplicar.
USE basicmarket_pedidos_mvp;
CREATE TABLE auditoria_configuracion_pedidos (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  tarifa_anterior BIGINT UNSIGNED NOT NULL,
  tarifa_nueva BIGINT UNSIGNED NOT NULL,
  motivo VARCHAR(500) NOT NULL,
  ocurrido_en DATETIME(6) NOT NULL
) ENGINE=InnoDB;
