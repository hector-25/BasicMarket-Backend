# Corrección manual de vistas y funciones de guardia (RF-05 / RF-09)

**Estado:** procedimiento de revisión y corrección manual. **NO EJECUTAR** sin
respaldo, autorización humana y una ventana controlada. Este documento no
ejecuta SQL, no crea cuentas ni reemplaza las migraciones. Corrige objetos ya
instalados **sin volver a ejecutar** los archivos aditivos, que fallarían o
duplicarían DDL.

## Cuándo usar esta guía

Los scripts candidatos crean objetos `SQL SECURITY DEFINER` sin fijar un
`DEFINER` explícito:

- Catálogo: `fn_guardia_cobro_activa()`, `vista_guardia_cobro`,
  `vista_guardia_venta_presencial` (archivos `reservas/005`, `007`, `008`).
- Pedidos: `vista_guardia_cobro` y sus equivalentes de venta presencial
  (`pedidos/sql/009`, `011`).

Si el objeto se creó con un `DEFINER` que no existe, no es estable o perdió
privilegios, la vista/función falla cerrada y las rutas responden 503. La
corrección se aplica sobre el objeto existente; **no** se reejecutan las
migraciones.

## Verificación previa (solo lectura)

Ejecutar como DBA con un `DEFINER` estable y mínimamente privilegiado. No usar
la cuenta de aplicación para estas consultas.

```sql
-- Sustituir el esquema por el real (basicmarket_catalogo_mvp / basicmarket_pedidos_mvp)
SHOW CREATE FUNCTION basicmarket_catalogo_mvp.fn_guardia_cobro_activa\G
SHOW CREATE VIEW basicmarket_catalogo_mvp.vista_guardia_cobro\G
SHOW CREATE VIEW basicmarket_catalogo_mvp.vista_guardia_venta_presencial\G
SHOW CREATE VIEW basicmarket_pedidos_mvp.vista_guardia_cobro\G

-- Confirmar que el trigger existe, es BEFORE UPDATE y conserva su nombre
SELECT TRIGGER_SCHEMA, TRIGGER_NAME, ACTION_TIMING, EVENT_MANIPULATION
FROM information_schema.TRIGGERS
WHERE EVENT_OBJECT_TABLE = 'reservas_stock';

-- Privilegios del definer y de la cuenta de aplicación
SHOW GRANTS FOR 'bm_catalogo_app'@'127.0.0.1';
SHOW GRANTS FOR 'bm_pedidos_app'@'127.0.0.1';
```

Criterios de aceptación antes de reactivar: el `DEFINER` existe, tiene
privilegios suficientes para leer `information_schema.TRIGGERS` y mantener la
función/vista, y la cuenta de aplicación conserva **solo** `SELECT` sobre la
vista y `EXECUTE` sobre la función (nunca `TRIGGER`, `ALTER`, `DROP`, `UPDATE`
ni `GRANT OPTION`).

## Corrección sin reejecutar migraciones

### Caso A · Corregir solo el `DEFINER` de una función

MySQL no permite `ALTER FUNCTION ... DEFINER`. Se recrea la función con el
`DEFINER` correcto y luego se restituye su `EXECUTE`:

```sql
-- PROPUESTA, NO EJECUTAR sin autorización y respaldo.
DROP FUNCTION IF EXISTS basicmarket_catalogo_mvp.fn_guardia_cobro_activa;

DELIMITER //
CREATE DEFINER='bm_catalogo_guardia'@'127.0.0.1' FUNCTION
  basicmarket_catalogo_mvp.fn_guardia_cobro_activa()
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

-- Restituir el privilegio perdido al recrear la función (ajustar cuenta real)
GRANT EXECUTE ON FUNCTION basicmarket_catalogo_mvp.fn_guardia_cobro_activa
  TO 'bm_catalogo_app'@'127.0.0.1';
```

### Caso B · Corregir solo el `DEFINER` de una vista

```sql
-- PROPUESTA, NO EJECUTAR sin autorización y respaldo.
ALTER DEFINER='bm_catalogo_guardia'@'127.0.0.1'
  SQL SECURITY DEFINER
  VIEW basicmarket_catalogo_mvp.vista_guardia_cobro AS
  SELECT TRIGGER_NAME nombre FROM information_schema.TRIGGERS
  WHERE TRIGGER_SCHEMA = 'basicmarket_catalogo_mvp'
    AND EVENT_OBJECT_TABLE = 'reservas_stock'
    AND TRIGGER_NAME = 'reservas_stock_guardia_cobro_bu'
    AND basicmarket_catalogo_mvp.fn_guardia_cobro_activa() = 1;

GRANT SELECT ON basicmarket_catalogo_mvp.vista_guardia_cobro
  TO 'bm_catalogo_app'@'127.0.0.1';
```

`ALTER ... VIEW` solo es válido en algunas versiones y no admite `OR REPLACE`
en todas; si no está disponible, usar `CREATE OR REPLACE` con `DEFINER=` y
`SQL SECURITY DEFINER` explícitos, **sin** tocar tablas ni triggers.

### Caso C · Falta el `EXECUTE` tras recrear

Recrear la función elimina sus privilegios. Conceder únicamente `EXECUTE` a la
cuenta de aplicación y `SELECT` a la vista; nunca privilegios de DDL o `TRIGGER`.

## Qué NO hacer

- No volver a aplicar `005`, `007`, `008`, `009`, `011`, `013`, `015`, `017` ni
  sus permisos: son aditivos y fallarían o duplicarían objetos.
- No usar `DROP DATABASE`, `TRUNCATE`, `DELETE` ni recrear tablas para
  "arreglar" una guardia.
- No conceder `TRIGGER`, `ALTER`, `DROP`, `CREATE USER` ni `GRANT OPTION`.
- No cambiar `SQL SECURITY` a `INVOKER`: expondría `information_schema` a la
  cuenta de aplicación.
- No activar flags (`RF09_*`, `RF11_*`, `NOTIFICACIONES_ENABLED`) antes de
  verificar y probar las guardias en MySQL real.

## Verificación posterior

```sql
SELECT basicmarket_catalogo_mvp.fn_guardia_cobro_activa();
SELECT nombre FROM basicmarket_catalogo_mvp.vista_guardia_cobro;
SELECT nombre FROM basicmarket_catalogo_mvp.vista_guardia_venta_presencial;
SHOW GRANTS FOR 'bm_catalogo_app'@'127.0.0.1';
```

Probar además, con cuentas de prueba y datos descartables: liberación de
reserva protegida rechazada, consumo sin evidencia de pago rechazado, y
transición válida aceptada. Los resultados deben registrarse sin contraseñas ni
salida sensible. Esta guía no sustituye la revisión humana ni las pruebas de
concurrencia, timeout y limpieza pendientes.
