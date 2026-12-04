-- CANDIDATO NO EJECUTADO. MySQL 8.0.16+; revisar versión, objetos, permisos,
-- respaldo y definer antes de ejecutar. No aplicar sobre esquema existente sin
-- revisar su estado y el plan de despliegue/rollback. Requiere 001 y 002.
-- Instalación nueva: aplicar este archivo completo (tabla, trigger, función y
-- vista). Para una instalación que ya tenía la guardia anterior, usar
-- 007_migracion_guardia_funcion.sql en lugar de este archivo.
USE basicmarket_catalogo_mvp;

-- Marcador irreversible por la cuenta de aplicación. La futura adquisición
-- debe bloquear primero reservas_stock FOR UPDATE, verificar que sea efectivo
-- confirmado y solo entonces insertar este marcador en la misma transacción.
CREATE TABLE reservas_stock_guardia_cobro (
  reserva_id VARBINARY(128) NOT NULL PRIMARY KEY,
  creado_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT fk_guardia_cobro_reserva FOREIGN KEY (reserva_id) REFERENCES reservas_stock(id)
) ENGINE=InnoDB;

DELIMITER //
CREATE TRIGGER reservas_stock_guardia_cobro_bu BEFORE UPDATE ON reservas_stock
FOR EACH ROW
BEGIN
  DECLARE guardias INT DEFAULT 0;
  IF OLD.estado <> NEW.estado AND NEW.estado = 'liberada' THEN
    -- Lectura de bloqueo, no snapshot anterior de REPEATABLE READ.
    SELECT COUNT(*) INTO guardias FROM reservas_stock_guardia_cobro
      WHERE reserva_id = OLD.id FOR UPDATE;
    IF guardias <> 0 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Reserva protegida';
    END IF;
  END IF;
END//
DELIMITER ;

-- La función comprueba en cada llamada que el trigger exista realmente sobre
-- reservas_stock, sea BEFORE UPDATE y conserve su nombre. No se confía en un
-- flag de configuración ni en una comprobación hecha una sola vez.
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
    WHERE TRIGGER_SCHEMA = 'basicmarket_catalogo_mvp'
      AND EVENT_OBJECT_TABLE = 'reservas_stock'
      AND TRIGGER_NAME = 'reservas_stock_guardia_cobro_bu'
      AND ACTION_TIMING = 'BEFORE'
      AND EVENT_MANIPULATION = 'UPDATE'
  ) INTO activa;
  RETURN activa;
END//
DELIMITER ;

-- La vista conserva el contrato usado por guardia-cobro.js:
--   SELECT nombre FROM vista_guardia_cobro WHERE nombre='...'
-- Devuelve el nombre solo si la función confirma que el trigger está activo.
-- La cuenta de aplicación solo recibe SELECT en la vista, no TRIGGER ni DDL.
CREATE SQL SECURITY DEFINER VIEW vista_guardia_cobro AS
  SELECT TRIGGER_NAME nombre FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA = 'basicmarket_catalogo_mvp'
    AND EVENT_OBJECT_TABLE = 'reservas_stock'
    AND TRIGGER_NAME = 'reservas_stock_guardia_cobro_bu'
    AND fn_guardia_cobro_activa() = 1;

-- Revisar concesiones efectivas y heredadas: la cuenta de Catálogo no debe
-- tener UPDATE, DELETE, DROP, ALTER, TRIGGER ni GRANT OPTION sobre la guardia.
-- GRANT SELECT, INSERT ON basicmarket_catalogo_mvp.reservas_stock_guardia_cobro TO 'bm_catalogo_app'@'127.0.0.1';
-- GRANT SELECT ON basicmarket_catalogo_mvp.vista_guardia_cobro TO 'bm_catalogo_app'@'127.0.0.1';
-- GRANT EXECUTE ON FUNCTION basicmarket_catalogo_mvp.fn_guardia_cobro_activa TO 'bm_catalogo_app'@'127.0.0.1';
