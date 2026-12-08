-- CANDIDATO: no ejecutar sin revisión y autorización humana. MySQL 8.0.16+.
USE basicmarket_pagos_mvp;
CREATE TABLE pago_presencial (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  clave CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  venta_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  caja_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  cajero_id BIGINT UNSIGNED NOT NULL,
  reserva_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  importe_centavos BIGINT UNSIGNED NOT NULL,
  estado VARCHAR(16) NOT NULL,
  UNIQUE KEY uq_presencial_clave (clave),
  UNIQUE KEY uq_presencial_venta (venta_id),
  UNIQUE KEY uq_presencial_reserva (reserva_id),
  CONSTRAINT ck_presencial_importe CHECK (importe_centavos > 0),
  CONSTRAINT ck_presencial_estado CHECK (estado IN ('preparado','incierto','pagado'))
) ENGINE=InnoDB;
CREATE TABLE auditoria_pago_presencial (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  clave CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  accion VARCHAR(32) NOT NULL,
  motivo VARCHAR(255) NOT NULL,
  creado_en TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_auditoria_presencial FOREIGN KEY (clave) REFERENCES pago_presencial(clave)
) ENGINE=InnoDB;
-- Permisos adicionales mínimos para la cuenta efectiva de Pagos:
-- SELECT, INSERT ON basicmarket_pagos_mvp.pago_presencial
-- INSERT ON basicmarket_pagos_mvp.auditoria_pago_presencial
-- Son independientes de los permisos existentes para otros flujos y del
-- SELECT sobre intento_pago necesario para el resumen administrativo.
-- Verificar también privilegios globales, de base, roles activos y cuentas
-- compartidas: no debe tener UPDATE, DELETE, TRIGGER, ALTER, DROP ni privilegios
-- administrativos que permitan alterar los registros o el esquema. La
-- inmutabilidad depende de esos permisos efectivos, no del CHECK de estado.
-- SET TRANSACTION ISOLATION LEVEL READ COMMITTED no requiere privilegio extra;
-- SELECT no usa FOR UPDATE ni LOCK TABLES. No crear usuarios ni ejecutar GRANT.
-- Una cuenta privilegiada o un administrador sí puede modificar datos: controlar
-- su acceso y auditarlo externamente antes de habilitar el candidato.
