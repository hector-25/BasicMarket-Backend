-- CANDIDATA, NO EJECUTADA. Requiere revisión humana, respaldo, MySQL InnoDB
-- y las migraciones 001, 002 y 005 (o su actualización 007) de reservas.
-- Seleccionar la base de Catálogo antes de aplicar. No crea cuentas ni ejecuta GRANT.
-- El marcador histórico y este marcador se insertan en la misma transacción,
-- después de bloquear reservas_stock FOR UPDATE y validar vigencia en MySQL.
CREATE TABLE reservas_venta_presencial_guardia (
  reserva_id VARBINARY(128) NOT NULL PRIMARY KEY,
  actor_id BIGINT UNSIGNED NOT NULL,
  creada_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT fk_venta_presencial_guardia_reserva FOREIGN KEY (reserva_id)
    REFERENCES reservas_stock(id)
) ENGINE=InnoDB;

-- Solo el adaptador de consumo, después de consultar Pagos por HMAC, inserta
-- esta evidencia en la misma transacción que el estado consumida. No insertar
-- por peticiones externas ni interpretar un 404 como evidencia.
CREATE TABLE reservas_venta_presencial_pago_verificado (
  reserva_id VARBINARY(128) NOT NULL PRIMARY KEY,
  verificada_en DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  CONSTRAINT fk_venta_presencial_pago_guardia FOREIGN KEY (reserva_id)
    REFERENCES reservas_venta_presencial_guardia(reserva_id)
) ENGINE=InnoDB;

-- Persiste al apagar el flag. La liberación, incluida la limpieza, se rechaza
-- para reservas marcadas; consumo requiere evidencia de la MISMA reserva.
-- La cuenta de aplicación no debe poder deshabilitar ni reemplazar el trigger.
DELIMITER //
CREATE TRIGGER reservas_venta_presencial_guardia_bu BEFORE UPDATE ON reservas_stock
FOR EACH ROW
BEGIN
  DECLARE marcada INT DEFAULT 0;
  DECLARE verificada INT DEFAULT 0;
  SELECT COUNT(*) INTO marcada FROM reservas_venta_presencial_guardia
    WHERE reserva_id=OLD.id FOR UPDATE;
  -- No permitir cambiar la identidad o el motivo para eludir esta guardia,
  -- ni confirmar por la ruta histórica antes o después de proteger.
  IF OLD.motivo='venta_presencial' OR marcada <> 0 THEN
    IF NOT (OLD.id <=> NEW.id) OR NOT (OLD.actor_id <=> NEW.actor_id)
       OR NOT (OLD.motivo <=> NEW.motivo) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Identidad de reserva presencial inmutable';
    END IF;
    IF OLD.estado <> NEW.estado AND NOT
       (OLD.estado='reservada' AND NEW.estado IN ('liberada','consumida')) THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Transicion presencial invalida';
    END IF;
  END IF;
  IF OLD.estado <> NEW.estado AND NEW.estado IN ('liberada','consumida') THEN
    IF marcada <> 0 AND NEW.estado='liberada' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Reserva presencial protegida';
    END IF;
    IF (marcada <> 0 OR OLD.motivo='venta_presencial') AND NEW.estado='consumida' THEN
      IF marcada <> 1 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Reserva presencial sin proteccion';
      END IF;
      SELECT COUNT(*) INTO verificada FROM reservas_venta_presencial_pago_verificado
        WHERE reserva_id=OLD.id FOR UPDATE;
      IF verificada <> 1 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Pago presencial no verificado';
      END IF;
    END IF;
  END IF;
END//
DELIMITER ;

-- El DBA debe seleccionar un definer estable que pueda leer TRIGGERS. La
-- vista no exige privilegio TRIGGER a la cuenta de aplicación.
CREATE SQL SECURITY DEFINER VIEW vista_guardia_venta_presencial AS
  SELECT TRIGGER_NAME nombre FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA=DATABASE() AND EVENT_OBJECT_TABLE='reservas_stock'
    AND TRIGGER_NAME='reservas_venta_presencial_guardia_bu'
    AND ACTION_TIMING='BEFORE' AND EVENT_MANIPULATION='UPDATE';

-- Concesiones propuestas, únicamente tras revisión por DBA; sustituir los
-- marcadores por la cuenta y base de Catálogo existentes. No conceder UPDATE,
-- DELETE, ALTER, DROP, TRIGGER ni GRANT OPTION sobre esta tabla ni la guardia
-- histórica. Revisar también privilegios heredados y roles activos.
-- GRANT SELECT, INSERT ON <base_catalogo>.reservas_venta_presencial_guardia TO <cuenta_catalogo>;
-- GRANT SELECT, INSERT ON <base_catalogo>.reservas_venta_presencial_pago_verificado TO <cuenta_catalogo>;
-- GRANT SELECT ON <base_catalogo>.vista_guardia_venta_presencial TO <cuenta_catalogo>;
-- La cuenta también necesita los permisos mínimos ya documentados para la
-- guardia histórica, las tablas de inventario y la vista de verificación.
-- Revisar los privilegios efectivos y probar trigger, cleanup y carreras reales.
-- La presencia del trigger por nombre no prueba su definición: comparar SHOW
-- CREATE TRIGGER con este archivo antes de habilitar, con revisión humana.
