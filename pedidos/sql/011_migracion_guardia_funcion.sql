-- MIGRACIÓN PARA INSTALACIONES EXISTENTES. NO EJECUTADA POR EL PROYECTO.
-- Requiere que 009 ya esté aplicado (trigger y vista previos) y 008 (columnas).
-- Reemplaza solo la vista y añade la función; no elimina ni recrea el trigger
-- pedidos_guardia_cobro_bu.
-- Ejecutar como DBA con el mismo definer estable usado para la vista anterior.
-- Antes: respaldar, revisar SHOW CREATE VIEW y SHOW GRANTS.
USE basicmarket_pedidos_mvp;

-- MySQL no admite CREATE OR REPLACE FUNCTION: se elimina y recrea la función.
-- Al recrearla se pierden sus privilegios, por eso el GRANT EXECUTE final.
DROP FUNCTION IF EXISTS fn_guardia_cobro_activa;

DELIMITER //
CREATE FUNCTION fn_guardia_cobro_activa()
RETURNS TINYINT
READS SQL DATA
SQL SECURITY DEFINER
BEGIN
  DECLARE activa TINYINT DEFAULT 0;
  SELECT EXISTS(
    SELECT 1 FROM information_schema.TRIGGERS
    WHERE TRIGGER_SCHEMA = 'basicmarket_pedidos_mvp'
      AND EVENT_OBJECT_TABLE = 'pedidos'
      AND TRIGGER_NAME = 'pedidos_guardia_cobro_bu'
      AND ACTION_TIMING = 'BEFORE'
      AND EVENT_MANIPULATION = 'UPDATE'
  ) INTO activa;
  RETURN activa;
END//
DELIMITER ;

-- Mantiene el contrato SELECT nombre FROM vista_guardia_cobro WHERE nombre=...
CREATE OR REPLACE SQL SECURITY DEFINER VIEW vista_guardia_cobro AS
  SELECT TRIGGER_NAME nombre FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA = 'basicmarket_pedidos_mvp'
    AND EVENT_OBJECT_TABLE = 'pedidos'
    AND TRIGGER_NAME = 'pedidos_guardia_cobro_bu'
    AND fn_guardia_cobro_activa() = 1;

-- Verificar después:
--   SELECT fn_guardia_cobro_activa();
--   SELECT nombre FROM vista_guardia_cobro;
--   SHOW GRANTS FOR 'bm_pedidos_app'@'127.0.0.1';
-- Quitar "-- " solo al aplicar.
-- GRANT EXECUTE ON FUNCTION basicmarket_pedidos_mvp.fn_guardia_cobro_activa TO 'bm_pedidos_app'@'127.0.0.1';
-- GRANT SELECT ON basicmarket_pedidos_mvp.vista_guardia_cobro TO 'bm_pedidos_app'@'127.0.0.1';
-- No conceder TRIGGER, DDL ni acceso a bases de otros servicios.
