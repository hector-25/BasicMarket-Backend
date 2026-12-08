-- CANDIDATO NO EJECUTADO. Requiere revisión humana de 013 a 016 y respaldo.
-- No activa rutas ni acredita las guardias de Catálogo y Pagos.
USE basicmarket_pedidos_mvp;
ALTER TABLE rf09_ventas
  MODIFY COLUMN fase ENUM('preparada','reservada','cobro_retenido','pagada','completada') NOT NULL DEFAULT 'preparada',
  ADD COLUMN evidencia_reserva JSON NULL,
  ADD COLUMN evidencia_pago JSON NULL;
