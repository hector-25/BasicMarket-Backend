-- CANDIDATO NO EJECUTADO. Requiere 008; revisar versión, esquema, definers,
-- privilegios y respaldo. No aplicar en un esquema existente sin revisión.
-- Instalación nueva: aplicar este archivo completo (trigger, función y vista).
-- Para una instalación que ya tenía la guardia anterior, usar
-- 011_migracion_guardia_funcion.sql en lugar de este archivo.
USE basicmarket_pedidos_mvp;
DELIMITER //
CREATE TRIGGER pedidos_guardia_cobro_bu BEFORE UPDATE ON pedidos
FOR EACH ROW
BEGIN
  IF OLD.cobro_intento_id IS NOT NULL THEN
    IF NOT (NEW.cobro_intento_id <=> OLD.cobro_intento_id) OR
       NOT (NEW.cobro_actor_id <=> OLD.cobro_actor_id) OR
       NEW.cobro_estado IS NULL OR
       (OLD.cobro_estado = 'pagado' AND NEW.cobro_estado <> 'pagado') OR
       NEW.estado = 'cancelado' OR
       (NEW.estado = 'entregado' AND NEW.cobro_estado <> 'pagado') THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Pedido protegido';
    END IF;
  END IF;
END//
DELIMITER ;

-- La función comprueba en cada llamada que el trigger exista realmente sobre
-- pedidos, sea BEFORE UPDATE y conserve su nombre. No se confía en un flag de
-- configuración ni en una comprobación hecha una sola vez.
-- SQL SECURITY DEFINER: la cuenta de aplicación puede consultar la vista sin
-- privilegios TRIGGER ni acceso directo a information_schema.
-- El DBA debe crearla con un definer estable y mínimamente privilegiado.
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

-- La vista conserva el contrato usado por server.js:
--   SELECT nombre FROM vista_guardia_cobro WHERE nombre='...'
-- Devuelve el nombre solo si la función confirma que el trigger está activo.
-- La cuenta de aplicación solo recibe SELECT en la vista, no TRIGGER ni DDL.
CREATE SQL SECURITY DEFINER VIEW vista_guardia_cobro AS
  SELECT TRIGGER_NAME nombre FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA = 'basicmarket_pedidos_mvp'
    AND EVENT_OBJECT_TABLE = 'pedidos'
    AND TRIGGER_NAME = 'pedidos_guardia_cobro_bu'
    AND fn_guardia_cobro_activa() = 1;

-- Cuenta exclusiva. Los privilegios previos a nivel de tabla prevalecen sobre
-- GRANT por columna: inspeccionar SHOW GRANTS y retirar excesos solo tras
-- aprobación expresa. No conceder acceso a bases de otros servicios.
-- GRANT SELECT (cobro_intento_id,cobro_estado,cobro_actor_id), UPDATE (cobro_intento_id,cobro_estado,cobro_actor_id) ON basicmarket_pedidos_mvp.pedidos TO 'bm_pedidos_app'@'127.0.0.1';
-- GRANT SELECT ON basicmarket_pedidos_mvp.vista_guardia_cobro TO 'bm_pedidos_app'@'127.0.0.1';
-- GRANT EXECUTE ON FUNCTION basicmarket_pedidos_mvp.fn_guardia_cobro_activa TO 'bm_pedidos_app'@'127.0.0.1';
