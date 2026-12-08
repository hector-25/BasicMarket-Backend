# Módulo 03 · comandos para Windows CMD

Este documento ordena la ejecución **manual y autorizada** de la compra en
efectivo. No se ha ejecutado ningún SQL ni se han creado cuentas desde el
repositorio. Nada de lo aquí descrito es un paso automático.

## 1. Requisitos locales

- Node.js 24.18+ y npm 11.16+ (`node -v`, `npm -v`).
- MySQL 8.4 escuchando en `127.0.0.1:3307`.
- Flutter 3.50+ solo para la app móvil.
- Cuatro procesos Backend y el panel Next.js.

## 2. Variables de entorno (CMD, misma sesión por proceso)

Crear `Backend\.env` a partir de `Backend\.env.example`. Nunca versionar `.env`
ni escribir secretos en este documento.

```bat
set NODE_ENV=development
set GATEWAY_PORT=4000
set AUTH_RF01_ENABLED=true
set AUTH_LOCAL_LOOPBACK_ONLY=true
set AUTH_REGISTRO_CLIENTE_CANDIDATO=false
set CATALOGO_ENABLED=true
set PEDIDOS_ENABLED=true
set WEB_ORIGIN=http://localhost:3000
set MOVIL_ORIGIN=basicmarket://movil
set INTERNAL_SERVICE_KEY=<secreto-aleatorio-de-32-o-mas-caracteres>
set RESERVAS_CLEANUP_ENABLED=false
set PAGOS_EFECTIVO_CANDIDATO=false
```

`PAGOS_EFECTIVO_CANDIDATO=true` solo tras aplicar y verificar las migraciones
de efectivo; debe ser coherente en Gateway, Catálogo, Pedidos y Pagos. Véase
`pagos/MIGRACION-EFECTIVO.md`.

`INTERNAL_SERVICE_KEY` debe ser el mismo en Gateway, Catálogo y Pedidos; si
falta, las reservas internas responden 503. `RESERVAS_CLEANUP_ENABLED=true`
solo después de aplicar la migración de sistema (paso 3, punto 3.4).

`AUTH_LOCAL_LOOPBACK_ONLY=true` es obligatorio para que Autenticación componga
su runtime local (junto con `NODE_ENV=development` y `AUTH_RF01_ENABLED=true`);
sin él, `/api/auth/login` responde 503. El registro público sigue cerrado por
código (`runtime.js`: `registrationEnabled = false`), aunque RF-01 esté activo.

El proxy de Autenticación del Gateway acepta `WEB_ORIGIN` y `MOVIL_ORIGIN`
(lista literal, sin comodines). No hace falta añadir `basicmarket://movil` a
`WEB_ORIGIN`.

Bases y cuentas dedicadas (cada servicio usa la suya):

```bat
set DB_NAME=basicmarket_autenticacion_mvp
set DB_USER=bm_auth_app
set CATALOGO_DB_USER=bm_catalogo_app
set PEDIDOS_DB_USER=bm_pedidos_app
```

## 3. Orden SQL (revisión y autorización humana obligatorias)

Aplicar solo lo que falte; no repetir scripts ya aplicados. Antes de ejecutar,
revisar cada archivo y confirmar el nombre de la base con `USE`.

1. Autenticación (si la base aún no existe):
   `preparacion-autenticacion/mvp-manual/01-esquema.sql`,
   `02-roles.sql`, `03-intentos.sql`, `04-grants-*.sql`.
2. Catálogo (base existente): `catalogo/sql/001_esquema.sql` y
   `002_demo.sql` solo si faltan.
3. Reservas de inventario, en este orden:
   `catalogo/reservas/001_candidato.sql`,
   `catalogo/reservas/002_claim_candidato.sql`,
   `catalogo/reservas/003_limpieza_sistema_candidato.sql`.
4. Permisos de Catálogo: `catalogo/sql/003_permisos_candidatos.sql` y
   `catalogo/reservas/004_permisos_candidatos.sql`. Ya están escritos para
   `bm_catalogo_app` en el host `127.0.0.1`; solo hay que quitar el prefijo
   `-- ` de cada `GRANT` y ejecutar como administrador de MySQL, en ese orden.
   El script de reservas sustituye `UPDATE (disponible)` por
   `UPDATE (disponible,reservado)` en `inventario`.
5. Pedidos: `pedidos/sql/001_carrito_candidato.sql`,
   `pedidos/sql/005_pedidos_candidato.sql`,
   `pedidos/sql/007_auditoria_configuracion_candidata.sql`.
6. Permisos de Pedidos: `pedidos/sql/002_permisos_candidatos.sql` y
   `pedidos/sql/006_permisos_pedidos_candidatos.sql`, ya escritos para
   `bm_pedidos_app` en el host `127.0.0.1`; quitar el prefijo `-- ` al aplicar.
7. Efectivo RF-05 (solo tras autorización): seguir el orden y comandos de
   `pagos/MIGRACION-EFECTIVO.md` (Pagos, barrera/guardia de Pedidos, guardia de
   Catálogo y permisos de `vista_guardia_cobro`).

Notas de seguridad:

- No conceder `DELETE` sobre reservas ni acceso cruzado entre bases.
- En MySQL 8.4, `SELECT ... FOR UPDATE` requiere `SELECT` y al menos uno de
  `DELETE`, `LOCK TABLES` o `UPDATE`. Revisar las consultas y permisos efectivos
  por tabla y cuenta; no ampliar privilegios a ciegas. Véase la
  [documentación oficial](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html).
- La limpieza de vencidas escribe en `reservas_stock_historial_sistema`; si esa
  tabla no existe, la limpieza permanece cerrada.
- Verificar el usuario efectivo con `SELECT CURRENT_USER();` en cada cuenta.

## 4. Arranque de procesos (una terminal por proceso)

```bat
cd Backend
npm run dev:auth
npm run dev:catalogo
npm run dev:pedidos
npm run dev:gateway
```

```bat
cd AdminWeb
npm run dev
```

App móvil en un teléfono físico por USB. Todos los servicios escuchan en
`127.0.0.1`, así que la IP de la red local **no** sirve: hay que redirigir el
puerto del teléfono al equipo con `adb reverse` (ruta de `adb` en este equipo:
`C:\Users\LENOVO\AppData\Local\Android\Sdk\platform-tools\adb.exe`):

```bat
set ADB=C:\Users\LENOVO\AppData\Local\Android\Sdk\platform-tools\adb.exe
"%ADB%" devices
"%ADB%" reverse tcp:4000 tcp:4000
cd Frontend
flutter devices
flutter run -d <ID_DEL_DISPOSITIVO>
```

Con `adb reverse`, el valor por defecto `http://127.0.0.1:4000` funciona y no
hace falta `--dart-define`. La redirección se pierde al desconectar el cable,
reiniciar el teléfono, reiniciar el servidor `adb` o cambiar de dispositivo, y
`flutter run` **no** la restablece: repetir `adb reverse` antes de cada
ejecución y comprobar que sigue activa:

```bat
"%ADB%" reverse --list
```

Si la lista está vacía, la app muestra **«No hay conexión con el servidor»**:
es un rechazo de socket antes de llegar al Gateway, no un problema de
credenciales ni del servidor. Comprobación desde el propio teléfono (200 =
túnel y Gateway correctos):

```bat
"%ADB%" shell "printf 'GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n' | nc -w 5 127.0.0.1 4000"
```

Diagnóstico de la app: en compilación de depuración cada petición imprime una
línea `[BM app]` en la consola de `flutter run` (o en
`"%ADB%" logcat -s flutter`). Nunca contiene contraseñas, tokens, cookies ni
cuerpos de respuesta:

| Evento | Qué informa |
|---|---|
| `config` | URL base, origen móvil, transporte y tiempo de espera |
| `peticion` | Método, URL sin consulta y tiempo de espera |
| `respuesta` | Estado HTTP, duración y número de `Set-Cookie` |
| `conexion_fallida` | `SocketException`/`HttpException`, código `osError`, duración y pista `adb reverse` |
| `tiempo_agotado` | `TimeoutException`, duración y tiempo de espera configurado |
| `json_invalido` | Estado HTTP, tamaño y posición del error, sin cuerpo |
| `cookies_guardadas` | Nombres de cookie guardados o eliminados, sin valores |
| `sesion_sin_usuario` / `sesion_incompleta` | Claves o tipos recibidos, sin valores |
| `login_rechazado` / `login_error` | Estado HTTP o tipo de excepción |

Emulador Android (alternativa, usa `10.0.2.2` para llegar al host):

```bat
cd Frontend
flutter run --dart-define=API_BASE_URL=http://10.0.2.2:4000
```

## 5. Alta manual de un cliente de prueba

El registro público sigue cerrado. La cuenta se crea con la cuenta de
aprovisionamiento (`DB_PROVISION_USER` / `DB_PROVISION_PASSWORD`), que debe
tener permiso de escritura solo sobre Autenticación. Para no dejar la
contraseña de aprovisionamiento en el historial de CMD, escríbela
temporalmente en `Backend/.env` (`DB_PROVISION_PASSWORD=`) y bórrala al
terminar:

```bat
cd Backend
set DB_PROVISION_USER=bm_auth_provision
npm run crear-personal
```

Datos de prueba fijados (correo verificado, cuenta habilitada, rol cliente):

| Campo | Valor |
|---|---|
| Nombre | `Cliente` |
| Apellido | `BasicMarket` |
| Correo | `cliente@basicmarket.test` |
| Teléfono | `0999999999` |
| Rol | `cliente` |

La contraseña se escribe dos veces en el prompt oculto: mínimo 12 caracteres,
máximo 72 bytes, al menos una letra y un número. El script guarda el hash
bcrypt (coste 12), registra la auditoría `personal_creado` y no crea clientes
desde la app ni desde la web.

### 5.1 Diagnóstico de inicio de sesión

El control de intentos bloquea **5 fallos por correo** o **30 por IP** en una
ventana de 15 minutos. Un intento bloqueado devuelve el mismo `401 Credenciales
inválidas` que una contraseña equivocada, y el bloqueo **no se reinicia** con
nuevos intentos: expira 15 minutos después del último fallo confirmado. Durante
el bloqueo ni siquiera se compara la contraseña, así que la correcta también
falla.

Comprobar la contraseña contra el hash sin verla (solo lectura):

```bat
cd Backend
npm run verificar-contrasena
```

Responde el correo y escribe la contraseña en el prompt oculto. Imprime el rol,
si está habilitada y verificada, el coste del hash, la longitud en bytes de lo
escrito y `Contraseña: COINCIDE` o `NO COINCIDE`. Nunca muestra la contraseña ni
el hash, no crea sesiones y no borra intentos. Si `COINCIDE` pero la app falla
con `login_clave_no_coincide detalle=N`, compara ese `N` con esta longitud: si
difieren, el teclado del teléfono agregó o cambió caracteres.

Restablecer solo la contraseña del cliente (requiere autorización humana):

```bat
cd Backend
npm run restablecer-contrasena
```

Solo acepta cuentas con rol `cliente`, pide la contraseña dos veces de forma
oculta, exige escribir `CONFIRMAR`, actualiza únicamente `hash_bcrypt` y
`cambiado_en` de esa credencial y deja auditoría `contrasena_restablecida`. No
toca correo, rol, estado ni intentos de login.

Diagnóstico por etapas (solo desarrollo local). Con `NODE_ENV=development` y
`AUTH_LOCAL_LOOPBACK_ONLY=true`, la consola de Autenticación escribe una línea
por rechazo, con la etapa y sin contraseña, hash, correo ni tokens:

```text
[Auth RF-01] etapa=login_bloqueo_intentos codigo=SIN_CODIGO
[Auth RF-01] etapa=login_clave_no_coincide codigo=SIN_CODIGO detalle=18
```

`detalle` solo aparece en `login_clave_no_coincide` y es la **longitud en bytes**
de la contraseña recibida: sirve para detectar un espacio, un salto de línea o
un carácter extra agregado por el teclado, sin registrar nunca el valor.

| Etapa | Significado |
|---|---|
| `login_bloqueo_intentos` | Límite de 5 fallos por correo (o 30 por IP) activo; no se comparó la contraseña |
| `login_usuario_ausente` | El correo no existe o no tiene credencial |
| `login_clave_no_coincide` | La contraseña recibida no coincide con el hash |
| `login_correo_distinto` | El registro devuelto no corresponde al correo normalizado |
| `login_cuenta_inhabilitada` | `habilitado = 0` |
| `login_correo_no_verificado` | Sin verificación o verificada después del intento |
| `login_rol_no_permitido` | Rol distinto de administrador, cajero o cliente |

La respuesta HTTP sigue siendo el mismo `401 Credenciales inválidas`; la etapa
solo aparece en la consola del servidor, nunca en la app. En la app, el ícono
del ojo permite mostrar la contraseña antes de enviarla, para detectar espacios
o caracteres agregados por el teclado.

## 6. Prueba real de un pedido en efectivo (CMD + curl.exe)

Sustituir correo y contraseña de prueba. Guardar cookies en un archivo local
ignorado por git.

```bat
cd %TEMP%
curl.exe -i -c cookies.txt -H "Content-Type: application/json" ^
  -d "{\"correo\":\"cliente.prueba@example.com\",\"contrasena\":\"<temporal>\"}" ^
  http://127.0.0.1:4000/api/auth/login

curl.exe -b cookies.txt http://127.0.0.1:4000/api/catalogo/productos

curl.exe -b cookies.txt -H "Content-Type: application/json" ^
  -d "{\"productoId\":\"1\",\"cantidad\":1}" ^
  http://127.0.0.1:4000/api/pedidos/carrito/items

for /f "tokens=7,8" %%a in ('findstr /C:"bm_csrf" cookies.txt') do set CSRF=%%b
for /f %%a in ('powershell -NoProfile -Command "[guid]::NewGuid().ToString()"') do set CLAVE=%%a

curl.exe -b cookies.txt -H "Content-Type: application/json" ^
  -H "Origin: basicmarket://movil" -H "x-csrf-token: %CSRF%" ^
  -d "{\"clave\":\"%CLAVE%\",\"modalidad\":\"retiro\",\"direccion\":null,\"metodoPago\":\"efectivo\",\"cupon\":null}" ^
  http://127.0.0.1:4000/api/pedidos
```

Resultado esperado: `201` con `pedido.estado = "pendiente_confirmacion"`. Si la
reserva no se pudo verificar, `202` con `estado =
"pendiente_reconciliacion"`; en ese caso no repetir la compra: el administrador
debe reconciliar en AdminWeb → Pedidos.

Comprobaciones de solo lectura (no modifican datos):

```sql
SELECT i.disponible, i.reservado
FROM basicmarket_catalogo_mvp.inventario i
JOIN basicmarket_catalogo_mvp.productos p ON p.id = i.producto_id
WHERE p.codigo = 'ARR-001';

SELECT id, estado, metodo, creada_en, vence_en
FROM basicmarket_catalogo_mvp.reservas_stock
ORDER BY creada_en DESC LIMIT 5;

SELECT id, estado, metodo_pago, total_centavos, creado_en
FROM basicmarket_pedidos_mvp.pedidos ORDER BY creado_en DESC LIMIT 5;

SELECT reserva_id, estado, actualizado_en
FROM basicmarket_pedidos_mvp.intentos_reserva ORDER BY actualizado_en DESC LIMIT 5;

SELECT CAST(reserva_id AS CHAR) reserva_id, producto_id, cantidad, precio
FROM basicmarket_catalogo_mvp.reservas_stock_items ORDER BY reserva_id;

SELECT CAST(id AS CHAR) reserva_id, resultado->>'$.estado' estado
FROM basicmarket_catalogo_mvp.reservas_stock_claims;

-- El reservado del inventario debe igualar la suma de reservas activas.
SELECT i.producto_id, i.disponible, i.reservado,
       COALESCE(SUM(CASE WHEN r.estado IN ('reservada','confirmada') THEN ri.cantidad END), 0) reservado_activo
FROM basicmarket_catalogo_mvp.inventario i
LEFT JOIN basicmarket_catalogo_mvp.reservas_stock_items ri ON ri.producto_id = i.producto_id
LEFT JOIN basicmarket_catalogo_mvp.reservas_stock r ON r.id = ri.reserva_id
GROUP BY i.producto_id, i.disponible, i.reservado;
```

Confirmación del personal: en AdminWeb → Pedidos, abrir el pedido y usar
“Confirmar pedido” con un motivo. Eso confirma la reserva de efectivo y avanza
el estado; **no registra ningún cobro**. Después se permite “Pasar a
preparación” y, en retiro, “Marcar listo para retiro” y “Registrar entrega”.

## 7. Mejoras pendientes antes de producción

El cierre funcional MVP se aprobó el 2 de diciembre de 2026. Queda pendiente:

- Prueba real de concurrencia (dos clientes por la última unidad).
- Prueba de timeout entre Pedidos y Catálogo. La reconciliación manual y la
  cancelación con liberación ya se verificaron el 2/12/2026.
- Limpieza de vencidas con reloj de base y auditoría de sistema.
- Regresión completa de Auth y del panel tras habilitar `PEDIDOS_ENABLED`.
- Trazabilidad: registrar en `historial_pedido` al administrador que reconcilia;
  hoy la reserva se atribuye al cliente dueño y no queda actor administrativo.
- Lectura de `auditoria` y `reservas_stock_historial` con un usuario de auditoría
  separado: el usuario de aplicación no tiene `SELECT` (privilegio mínimo).
