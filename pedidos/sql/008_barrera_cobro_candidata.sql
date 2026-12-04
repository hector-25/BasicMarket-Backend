-- CANDIDATA NO EJECUTADA. Revisar esquema, privilegios y respaldo antes de
-- autorización humana. MySQL 8.0.16+. No ejecutar si las columnas ya existen.
-- DDL implícitamente confirma y puede bloquear la tabla; planificar ventana.
USE basicmarket_pedidos_mvp;
ALTER TABLE pedidos
  ADD COLUMN cobro_intento_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN cobro_estado VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN cobro_actor_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT ck_pedido_barrera_cobro CHECK (
    (cobro_intento_id IS NULL AND cobro_estado IS NULL AND cobro_actor_id IS NULL)
    OR (cobro_intento_id IS NOT NULL AND cobro_estado IS NOT NULL AND cobro_actor_id IS NOT NULL
        AND cobro_estado IN ('retenido','incierto','pagado'))
  );
