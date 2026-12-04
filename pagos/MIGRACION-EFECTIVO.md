# Migración y pruebas manuales: efectivo RF-05

Documento operativo para dejar el flujo **candidato** de efectivo listo para
pruebas reales. Nada de esto se ejecutó automáticamente. Requiere autorización
humana, respaldo y revisión de cada archivo antes de aplicarlo.

## 1. Preflight de solo lectura

```cmd
cd /d C:\Users\LENOVO\Desktop\BasicMarket_documentacion_3_archivos\Backend
set MYSQL="C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe"

%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SELECT VERSION(), @@port; SHOW DATABASES;"
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SHOW CREATE TABLE basicmarket_pedidos_mvp.pedidos; SHOW CREATE TABLE basicmarket_catalogo_mvp.reservas_stock;"
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SHOW TRIGGERS FROM basicmarket_pedidos_mvp; SHOW TRIGGERS FROM basicmarket_catalogo_mvp;"
```

Confirmar que no existan ya las columnas `cobro_*`, la tabla
`reservas_stock_guardia_cobro`, los triggers `*_guardia_cobro_bu` ni las vistas
`vista_guardia_cobro`. No repetir DDL ya aplicado.

## 2. Orden SQL definitivo

### 2.1 Instalación nueva

Aplicar en este orden, revisando cada archivo y su `USE`:

```cmd
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\001-candidato.sql
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pedidos\sql\008_barrera_cobro_candidata.sql
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pedidos\sql\009_guardia_cobro_candidata.sql
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < catalogo\reservas\005_guardia_cobro_candidata.sql
```

### 2.2 Instalaciones existentes que ya tenían la guardia anterior

Si `009` y `005` ya se aplicaron con la vista que consultaba directamente
`information_schema`, **no repetir** esos archivos. Aplicar solo las migraciones
que añaden `fn_guardia_cobro_activa()` y reemplazan la vista por una que la usa:

```cmd
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pedidos\sql\011_migracion_guardia_funcion.sql
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < catalogo\reservas\007_migracion_guardia_funcion.sql
```

Estas migraciones no eliminan ni recrean los triggers
`pedidos_guardia_cobro_bu` ni `reservas_stock_guardia_cobro_bu`, y no tocan
`reservas_stock_guardia_cobro`. Solo eliminan y recrean la función (MySQL no
admite `CREATE OR REPLACE FUNCTION`) y reemplazan la vista.

### 2.3 Función y vistas

- `fn_guardia_cobro_activa()` devuelve `1` solo si existe el trigger esperado en
  `information_schema.TRIGGERS` con esquema, tabla, nombre, `BEFORE` y `UPDATE`.
  Es `READS SQL DATA SQL SECURITY DEFINER`; el DBA la crea con un definer estable
  con acceso a `information_schema`.
- `vista_guardia_cobro` es `SQL SECURITY DEFINER` y devuelve el nombre solo
  cuando la función retorna `1`. Se conserva el contrato
  `SELECT nombre FROM vista_guardia_cobro WHERE nombre='...'` usado por
  Catálogo y Pedidos.
- Los triggers y vistas **no se verificaron contra MySQL real en esta tarea**.
  La comprobación real de la función y las vistas queda pendiente de ejecución
  autorizada; el código sigue fallando cerrado si no las encuentra.

- `pagos\sql\003-efectivo-candidato.sql` solo es necesario si `001` se instaló
  con una revisión anterior que no admitía `pagado`.
- `009` y `005` crean triggers y vistas `SQL SECURITY DEFINER`. Revisar que el
  definer sea una cuenta administrativa estable con acceso a
  `information_schema`; la cuenta de aplicación no debe tener `TRIGGER` ni DDL.

## 3. Permisos manuales

Crear antes la cuenta `bm_pagos_app@127.0.0.1` (no se crea aquí). No usar `root`
ni reutilizar cuentas de otros servicios.

```cmd
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\002-permisos-candidato.sql

%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "GRANT SELECT, INSERT ON basicmarket_catalogo_mvp.reservas_stock_guardia_cobro TO 'bm_catalogo_app'@'127.0.0.1'; GRANT SELECT ON basicmarket_catalogo_mvp.vista_guardia_cobro TO 'bm_catalogo_app'@'127.0.0.1'; GRANT EXECUTE ON FUNCTION basicmarket_catalogo_mvp.fn_guardia_cobro_activa TO 'bm_catalogo_app'@'127.0.0.1';"

%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "GRANT SELECT ON basicmarket_pedidos_mvp.vista_guardia_cobro TO 'bm_pedidos_app'@'127.0.0.1'; GRANT EXECUTE ON FUNCTION basicmarket_pedidos_mvp.fn_guardia_cobro_activa TO 'bm_pedidos_app'@'127.0.0.1';"
```

Verificar privilegios efectivos (los GRANT de tabla completa prevalecen sobre
los de columna):

```cmd
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SHOW GRANTS FOR 'bm_pagos_app'@'127.0.0.1'; SHOW GRANTS FOR 'bm_pedidos_app'@'127.0.0.1'; SHOW GRANTS FOR 'bm_catalogo_app'@'127.0.0.1';"
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SELECT fn_guardia_cobro_activa();" basicmarket_pedidos_mvp
%MYSQL% --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SELECT nombre FROM vista_guardia_cobro;" basicmarket_pedidos_mvp
```

`EXECUTE` se concede únicamente al usuario de cada microservicio. Al recrear la
función se pierden sus privilegios; repetir el `GRANT EXECUTE` tras la
migración. La vista se ejecuta con su definer, así que la app no necesita
privilegios sobre `information_schema`.

`SELECT ... FOR UPDATE` en MySQL 8.4 exige `SELECT` y al menos uno de `UPDATE`,
`DELETE` o `LOCK TABLES`. Pagos ya recibe `UPDATE (estado)`; Pedidos y Catálogo
conservan sus GRANT de tabla de los scripts anteriores.

## 4. Variables de entorno (misma sesión CMD por proceso)

Además de las variables ya documentadas en `pedidos/COMANDOS-CMD.md`:

```bat
set PAGOS_EFECTIVO_CANDIDATO=true
set PAGOS_DB_HOST=127.0.0.1
set PAGOS_DB_PORT=3307
set PAGOS_DB_USER=bm_pagos_app
set PAGOS_DB_PASSWORD=<contraseña-local-no-versionada>
```

`PAGOS_EFECTIVO_CANDIDATO=true` debe estar presente y ser coherente en Gateway,
Catálogo, Pedidos y Pagos. Si falta o es distinto, las rutas y guardias fallan
cerradas. `PAGOS_DB_USER` debe ser distinto de las cuentas de Auth, Catálogo y
Pedidos; el proceso no arranca el flujo si la configuración no cumple.

## 5. Arranque

Cinco terminales en `Backend` (una por proceso) y una en `AdminWeb`:

```cmd
npm run dev:auth
npm run dev:catalogo
npm run dev:pedidos
npm run dev:pagos
npm run dev:gateway
```

```cmd
cd /d C:\Users\LENOVO\Desktop\BasicMarket_documentacion_3_archivos\AdminWeb
npm run dev
```

Comprobación rápida:

```cmd
curl.exe -s http://127.0.0.1:4004/health
curl.exe -s http://127.0.0.1:4000/health
curl.exe -s http://127.0.0.1:4002/health
curl.exe -s http://127.0.0.1:4003/health
```

## 6. Prueba funcional mínima

1. Iniciar sesión como **administrador** en AdminWeb.
2. Abrir un pedido en efectivo con reserva confirmada.
3. Verificar que el detalle muestra el total y el botón de registro.
4. Registrar el efectivo; debe quedar `Pago confirmado`.
5. Recargar: el estado debe persistir y no ofrecer un segundo cobro.
6. Simular un corte (detener Pagos o Pedidos durante el POST): la interfaz debe
   mostrar resultado incierto, no “no pagado”.
7. Al volver a estar disponible, usar **Completar la operación pendiente** con la
   misma sesión de administrador; no debe crearse otro cobro.
8. Intentar cancelar el pedido cobrado: debe quedar bloqueado y AdminWeb/Flutter
   no deben ofrecer «Cancelar pedido» cuando el pedido ya tiene cobro.
9. Iniciar sesión como **cajero**: no debe ver ni ejecutar el cobro.

### 6.1 Verificación manual registrada

El usuario verificó manualmente el flujo el 3 de diciembre de 2026 con MySQL
8.4.13 en el puerto 3307 y los servicios 4000–4004:

- Pedido `d44e56fa-a24d-45b1-9644-3790d4bc4182`; pago único de 320 centavos.
- Cobro confirmado desde AdminWeb y visible desde Android.
- Cancelación del pedido pagado rechazada; pedido preparado, listo y entregado.
- Estado final del pedido: `entregado`; estado del cobro: `pagado`.
- Producto ARR-001 con 43 disponibles y 0 reservadas.
- Auditoría del pago: `preparar` y `confirmar_efectivo`.
- Clave de idempotencia coincidente con la referencia de cobro de Pedidos.
- La función y las vistas `SQL SECURITY DEFINER` se aplicaron manualmente en
  MySQL y se consultaron correctamente desde Node.js con los usuarios limitados.

Esta evidencia es manual y no se reproduce automáticamente en las pruebas.

### 6.2 Pruebas automatizadas focalizadas

| Ámbito | Comando | Resultado |
|---|---|---|
| Backend (guardia, API, idempotencia) | `npx jest tests/pedidos-barrera-cobro.test.js tests/pedidos-api.test.js tests/pagos-efectivo-integracion.test.js` | 3 suites / 29 pruebas aprobadas |
| Backend (Pedidos y Pagos) | `npx jest tests/pedidos tests/pagos` | 10 suites / 131 pruebas aprobadas |
| AdminWeb (proxy, panel y cobro) | `npx vitest run tests/orders-proxy.test.ts tests/orders-panel.test.tsx tests/cash-payment.test.tsx` | 3 archivos / 28 pruebas aprobadas |
| AdminWeb (tipos) | `npx tsc --noEmit` | sin errores |
| Flutter (cliente) | `flutter test test/api_client_test.dart` | 16 pruebas aprobadas |
| Flutter (pantallas) | `flutter test test/widget_test.dart` | 8 pruebas aprobadas |
| Flutter (estático) | `flutter analyze` | sin problemas |

Las pruebas automatizadas usan dobles: no ejecutan SQL, no modifican bases y no
demuestran por sí solas el comportamiento de InnoDB ni de los definers.

## 7. Rollback

No ejecutar sin respaldo y autorización. El rollback implica eliminar triggers,
vistas, marcadores y columnas, y puede dejar datos incoherentes. Si hay cobros
registrados, no borrar `intento_pago` ni `auditoria_pago`; conservar evidencia y
detener el flujo. El rollback seguro requiere revisión caso por caso.
