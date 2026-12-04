-- Consulta manual NO destructiva, sin conexion automatica ni DELETE.
-- Requiere autorizacion para consultar la base aislada existente.
-- La politica historica exige al menos 24 h tras el fin de vigencia;
-- para fallos, este fin incluye confirmada_en + 15 minutos.
-- Solo informa solicitudes con dos ambitos y ambas filas antiguas.
-- NO equivale a una rutina de purga segura: faltan bloqueos, revalidacion
-- transaccional, privilegios separados, auditoria y aprobacion del operador.
USE `basicmarket_autenticacion_mvp`;
SELECT COUNT(*) AS solicitudes_candidatas_solo_lectura
FROM (
  SELECT solicitud_id
  FROM intentos_autenticacion
  GROUP BY solicitud_id
  HAVING COUNT(*) = 2
    AND COUNT(DISTINCT ambito) = 2
    AND SUM(CASE WHEN vence_en < UTC_TIMESTAMP(6) - INTERVAL 24 HOUR
      AND (estado <> 'fallido' OR
        confirmada_en < UTC_TIMESTAMP(6) - INTERVAL 24 HOUR - INTERVAL 15 MINUTE)
      THEN 0 ELSE 1 END) = 0
) AS candidatas;
