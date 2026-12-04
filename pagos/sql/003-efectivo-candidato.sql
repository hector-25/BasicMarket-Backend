-- NO EJECUTADO; requiere revisión de datos y autorización humana independiente.
-- MySQL 8.0.16+; 001 debe estar aplicado y sin colisiones de nombres CHECK.
-- Instalación nueva: 001 de esta revisión ya admite 'pagado' y
-- 'confirmar_efectivo'; este archivo sigue siendo válido porque reemplaza los
-- CHECK por nombre. Aplicarlo solo si 001 se instaló con la versión anterior.
USE basicmarket_pagos_mvp;
ALTER TABLE intento_pago DROP CHECK ck_intento_estado,
  ADD CONSTRAINT ck_intento_estado CHECK (estado IN ('preparado','abandonado','pagado'));
ALTER TABLE auditoria_pago DROP CHECK ck_auditoria_accion,
  ADD CONSTRAINT ck_auditoria_accion CHECK (accion IN ('preparar','abandonar','confirmar_efectivo'));
