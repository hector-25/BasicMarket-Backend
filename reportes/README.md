# RF-10 Reportes: implementación candidata conectada

`GET /api/reportes?desde=2026-01-01&hasta=2026-01-31` y
`GET /api/reportes/exportar?desde=2026-01-01&hasta=2026-01-31` pasan por
Gateway y exigen sesión de administrador. Ambos parámetros son obligatorios,
fechas inclusivas AAAA-MM-DD en America/Guayaquil; la consulta usa límites UTC
semiabiertos. El exportador devuelve CSV UTF-8 con BOM y columnas
`seccion,campo,valor`, neutralizando fórmulas. Las respuestas son `no-store`.

## Respuesta JSON

```json
{
  "periodo": { "desde": "2026-01-01", "hasta": "2026-01-31", "zonaHoraria": "America/Guayaquil" },
  "resumen": { "ingresosConfirmadosCentavos": "680", "reembolsosCentavos": null, "conciliacion": "conciliado" },
  "ventas": { "items": [{ "id": "00000000-0000-4000-8000-000000000001", "cajaId": "00000000-0000-4000-8000-000000000002", "estado": "completada", "totalCentavos": "680", "creadaEn": "2026-01-01T06:00:00.000000Z" }] },
  "inventario": { "items": [{ "id": "1", "codigo": "P1", "nombre": "Producto", "activo": true, "stockMinimo": 2, "disponible": 2, "reservado": 1, "stockBajo": true }] },
  "pedidos": { "porModalidad": { "retiro": 1, "domicilio": 0 }, "items": [{ "id": "00000000-0000-4000-8000-000000000003", "estado": "confirmado", "modalidad": "retiro", "metodoPago": "efectivo", "totalCentavos": "680", "creadoEn": "2026-01-01T06:00:00.000000Z" }] },
  "pagos": { "items": [{ "id": "00000000-0000-4000-8000-000000000004", "pedidoId": "00000000-0000-4000-8000-000000000003", "ventaId": null, "metodo": "efectivo", "estado": "pagado", "importeCentavos": "680", "confirmadoEn": "2026-01-01T06:00:00.000000Z", "conciliacion": "conciliado" }] },
  "cajas": { "items": [{ "id": "00000000-0000-4000-8000-000000000002", "cajeroId": "3", "estado": "cerrada", "saldoInicialCentavos": "0", "abiertaEn": "2026-01-01T05:00:00.000000Z", "cerradaEn": "2026-01-01T12:00:00.000000Z", "ingresosCentavos": "680", "efectivoEsperadoCentavos": "680", "efectivoContadoCentavos": "680", "diferenciaCentavos": "0" }] }
}
```

Ejemplo ilustrativo: sus elementos no necesariamente describen una misma
transacción. Importes y diferencias son cadenas decimales enteras en centavos;
identificadores numéricos son cadenas. `null` significa no disponible, no cero.
`ventas` y `pedidos` se filtran por creación; `cajas`, por apertura **o** cierre
en el período (una caja aparece una sola vez); `pagos`, por confirmación.
`pedidos.porModalidad` cuenta todos los pedidos creados en el período, incluidos
cancelados, en `retiro` y `domicilio`. `metodoPago` refleja el valor histórico
del pedido; un valor histórico `tarjeta` no habilita su procesamiento.
Inventario es instantáneo y stock bajo significa disponible
menor o igual a `stockMinimo`. Cierre sin resultado vinculable devuelve
cualquiera de los cuatro importes de cierre como `null`; los valores presentes
inválidos producen 503. El cierre proviene de `rf09_operaciones.resultado`.

Ingresos suman únicamente pagos confirmados conciliados, nunca se suman de nuevo
las ventas. Por cada pago se verifica por ID el pedido o venta, sin restringir
su fecha de creación. Pedido cancelado aparece con conciliación `cancelado` y
no suma; venta todavía no completada aparece `pendiente` y no suma. El resumen
es `pendiente` si existe alguna de esas situaciones; ante origen ausente,
importe diferente, duplicado o fuente caída se responde 503. Reembolsos no
tienen fuente fiable y se expresan como `null`. No es una instantánea distribuida:
las fuentes se consultan separadamente y la conciliación puede fallar ante
operaciones concurrentes; reintentar no modifica datos.

Limitación de estados: `pagos.items` incluye únicamente cobros confirmados con
`estado: "pagado"`; no representa los pendientes y no permite inferir su
cantidad. La tabla presencial no tiene fecha propia de creación fiable para
filtrarlos; no se inventa una fecha ni se incluyen en ingresos.

## Operación y permisos

Requiere `REPORTES_ENABLED=true`, servicios de Catálogo y Pedidos habilitados,
configuración propia de Pagos, clave interna HMAC y pool dedicado de Reportes.
El Gateway reenvía únicamente rutas internas previstas y locales; Reportes
consulta por HTTP a través de él. La auditoría de cada consulta/exportación se
inserta antes de responder; si falla, se responde 503. Cada fuente limita a
10 000 registros y el lookup a lotes de 100 IDs; superar el límite falla cerrado.
El Gateway limita la URL interna a 4096 caracteres; un lote codificado de 100
UUID cabe en ese límite.

Variables de desarrollo en `.env.example`: `REPORTES_ENABLED` (apagado por
defecto), `REPORTES_PORT`, `REPORTES_DB_HOST`, `REPORTES_DB_PORT`,
`REPORTES_DB_USER` y `REPORTES_DB_PASSWORD` (vacía en el ejemplo). Se requieren
además `NODE_ENV=development`, `AUTH_RF01_ENABLED`, `CATALOGO_ENABLED`,
`PEDIDOS_ENABLED`, configuración de base independiente de cada servicio y
`INTERNAL_SERVICE_KEY`; configurar claves fuera del repositorio. Tras revisión
y aplicación manual autorizada del esquema y permisos, iniciar en terminales
separadas, desde `Backend/`, `npm run dev:auth`, `npm run dev:catalogo`,
`npm run dev:pedidos`, `npm run dev:pagos`, `npm run dev:gateway` y
`node --env-file-if-exists=.env reportes/server.js`. No habilitar flags ni
aplicar SQL automáticamente.

`sql/001_auditoria_candidata.sql` y `sql/002_permisos_fuentes_candidatos.sql`
son candidatos no ejecutados. La cuenta de Catálogo requiere lectura de
productos e inventario; Pedidos de pedidos, rf09_ventas, rf09_cajas y
rf09_operaciones; Pagos de intento_pago, auditoria_pago, pago_presencial y
auditoria_pago_presencial; Reportes solo inserta en su propia auditoría. Ver
columnas concretas en 002. Las tablas presenciales de Pagos requieren
`pagos/sql/005`, y las de Pedidos las migraciones RF-09 013–017. Esquema o
permisos incompletos producen 503; no se ha aplicado ningún permiso.

Para revisión manual desde CMD, con un login-path administrativo ya configurado
de forma segura y sin poner contraseñas en argumentos, desde `Backend`:

```cmd
type reportes\sql\001_auditoria_candidata.sql
type reportes\sql\002_permisos_fuentes_candidatos.sql
mysql --login-path=administrador_local --execute="SHOW GRANTS FOR 'bm_pedidos_app'@'127.0.0.1'"
```

Repetir `SHOW GRANTS` para las cuentas candidatas de Catálogo, Pagos y Reportes
y revisar roles activos y privilegios efectivos. Solo después de respaldo,
revisión del DBA y autorización expresa, el operador puede aplicar el esquema:

```cmd
mysql --login-path=administrador_local < reportes\sql\001_auditoria_candidata.sql
```

Los ejemplos GRANT de 002 están comentados: el DBA debe verificar nombres y
host reales y ejecutar manualmente solo los aprobados; redirigir 002 tal como
está **no concede permisos**. No crear usuarios ni conceder acceso cruzado.

### Propuesta de cuenta dedicada (solo revisión)

Si se autoriza expresamente crear la cuenta y el DBA confirma que no existe,
podría preparar por separado una cuenta limitada al host de conexión local
`'bm_reportes_app'@'127.0.0.1'`. Los siguientes ejemplos son **propuesta, no
ejecución**, y el marcador debe sustituirse fuera del repositorio:

```sql
-- CREATE USER 'bm_reportes_app'@'127.0.0.1' IDENTIFIED BY '<CONTRASEÑA_GENERADA_FUERA_DEL_REPOSITORIO>';
-- GRANT INSERT (actor_id,accion,desde,hasta,ocurrido_en) ON basicmarket_reportes_mvp.auditoria_reportes TO 'bm_reportes_app'@'127.0.0.1';
```

El DBA debe introducir la contraseña generada mediante su herramienta segura
autorizada, sin argumentos de línea de comandos ni archivos compartidos, y
comprobar que la herramienta, el historial y los registros del servidor no la
expongan. En CMD puede deshabilitar el historial interactivo de MySQL con
`set MYSQL_HISTFILE=NUL` antes de abrir el cliente, sin que esto sustituya la
revisión de logs del servidor. Guardar la credencial en el mecanismo local de
secretos aprobado; no escribirla en esta documentación ni en control de
versiones. Verificar la cuenta, el host y sus privilegios efectivos tras la
acción autorizada. No crear la cuenta ni ejecutar GRANT automáticamente.

La fecha de pago es `creado_en` de la acción `confirmar_efectivo` en
`auditoria_pago` o `auditoria_pago_presencial`. Antes de filtrar, Pagos exige
una única confirmación para cada pago pagado: auditoría histórica faltante o
duplicada bloquea el reporte completo. No se corrigen históricos.

**No listo para producción:** requiere revisión y aplicación manual autorizada
de SQL y permisos, verificaciones MySQL reales, concurrencia y reconciliación
distribuida. Las pruebas inyectadas no sustituyen esas verificaciones.
