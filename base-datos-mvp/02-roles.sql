-- BASICMARKET MVP - RF-01
-- PASO 2: datos de roles. Ejecutar una sola vez sobre `roles` vacia.
-- Idempotente por si el operador repite el paso tras un fallo parcial.

USE `basicmarket_autenticacion_mvp`;

INSERT INTO roles (codigo) VALUES
  ('cliente'), ('cajero'), ('repartidor'), ('administrador')
ON DUPLICATE KEY UPDATE id = id;

-- Verificacion manual:
-- SELECT id, codigo FROM roles ORDER BY id;
