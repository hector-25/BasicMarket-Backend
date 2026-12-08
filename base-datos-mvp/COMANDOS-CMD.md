# BASICMARKET MVP - RF-01: comandos manuales (Windows CMD)

Estos comandos **no se ejecutaron**. El operador debe revisarlos, elegir sus
propias contrasenas y ejecutarlos uno por uno. No guardar contrasenas en
archivos, historial, capturas ni en este repositorio.

**Estado vigente:** el operador informó que creó el esquema y validó permisos,
bloqueos, inserciones y rollback. El servidor puede componer el proveedor en el
modo local de desarrollo, pero el login completo y la concurrencia siguen sin
validarse. No activar registro público ni recuperación. Todas las solicitudes
locales comparten el límite por IP; no es identificación individual. Las tablas
de intentos crecen sin purga destructiva implementada. No habilitar el login
hasta revisar las condiciones y completar las pruebas pendientes.

Cliente: `C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe`.
Instancia: MySQL 8.4.13 en `127.0.0.1:3307`.

---

## 1. Crear la base y el esquema

Abrir CMD y entrar al cliente con una cuenta administrativa revisada
(la contrasena se pide de forma interactiva):

```cmd
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --no-defaults --host=127.0.0.1 --port=3307 --user=ADMIN_REVISADO --password
```

Dentro del cliente, comprobar el destino antes de crear nada:

```sql
SELECT @@version, @@port, @@hostname;
SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA
WHERE SCHEMA_NAME = 'basicmarket_autenticacion_mvp';
```

Si la base **no existe**, ejecutar en este orden (rutas absolutas):

```sql
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/00-base.sql;
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/01-esquema.sql;
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/02-roles.sql;
```

Detenerse ante cualquier error. No repetir a ciegas ni borrar datos.

---

## 2. Crear las cuentas de aplicación

Sustituir cada `<CLAVE_...>` por una contrasena larga y aleatoria elegida por
el operador. No reutilizar la contrasena administrativa. El host `127.0.0.1`
puede requerir `localhost` según la resolución del servidor; comprobar con
`SELECT USER(), CURRENT_USER();` desde la conexión de la aplicación.

```sql
CREATE USER 'bm_auth_app'@'127.0.0.1' IDENTIFIED BY '<CLAVE_APP>';
CREATE USER 'bm_auth_registro'@'127.0.0.1' IDENTIFIED BY '<CLAVE_REGISTRO>';
CREATE USER 'bm_auth_provision'@'127.0.0.1' IDENTIFIED BY '<CLAVE_PROVISION>';
```

Aplicar los permisos mínimos:

```sql
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/03-permisos.sql;
```

Verificar que ninguna cuenta tiene privilegios globales ni `GRANT OPTION`:

```sql
SHOW GRANTS FOR 'bm_auth_app'@'127.0.0.1';
SHOW GRANTS FOR 'bm_auth_registro'@'127.0.0.1';
SHOW GRANTS FOR 'bm_auth_provision'@'127.0.0.1';
```

---

## 3. Verificación de estructura y barrera de registro

```sql
USE basicmarket_autenticacion_mvp;
SHOW TABLES;
SELECT id, codigo FROM roles ORDER BY id;
SHOW TRIGGERS LIKE 'usuarios';
SHOW CREATE TABLE sesiones;
SHOW CREATE TABLE renovaciones_sesion;
SHOW CREATE TABLE intentos_coordinacion;
SHOW CREATE TABLE intentos_autenticacion;
```

Prueba negativa de la barrera (con `bm_auth_registro`, en otra conexión):

```cmd
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --no-defaults --host=127.0.0.1 --port=3307 --user=bm_auth_registro --password basicmarket_autenticacion_mvp
```

```sql
-- Debe fallar con ERROR 1644: el registro público no puede crear administradores.
INSERT INTO usuarios (rol_id, nombre, apellido, correo_normalizado, telefono, creado_en, actualizado_en)
VALUES ((SELECT id FROM roles WHERE codigo = 'administrador'), 'Prueba', 'Bloqueada',
        'bloqueada@example.invalid', '0000000000', UTC_TIMESTAMP(6), UTC_TIMESTAMP(6));
```

Si esa inserción **funciona**, detener el despliegue y no habilitar el registro.

Prueba positiva y de privilegios de bloqueo con `bm_auth_app` (otra conexión):

```cmd
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --no-defaults --host=127.0.0.1 --port=3307 --user=bm_auth_app --password basicmarket_autenticacion_mvp
```

```sql
-- Debe funcionar: el login y la verificación usan SELECT ... FOR UPDATE.
START TRANSACTION;
SELECT id FROM usuarios WHERE correo_normalizado = 'ausente@example.invalid' FOR UPDATE;
ROLLBACK;
```

Si `SELECT ... FOR UPDATE` falla con **ERROR 1142**, **detenerse y reportar**.
No ampliar a `UPDATE` de tabla completa ni a privilegios globales por iniciativa
propia: primero debe revisarse y autorizarse el ajuste de permisos.

Limpieza de las filas de prueba (solo con autorización; si se prefiere, dejar la
base y repetir el despliegue en una instancia limpia):

```sql
-- NO ejecutar sin confirmación humana.
-- DELETE FROM usuarios WHERE correo_normalizado IN ('permitida@example.invalid','bloqueada@example.invalid');
```

---

## 4. Variables de entorno (sesión de CMD)

Copiar `Backend/.env.example` a `Backend/.env` y completar los valores reales
(el archivo `.env` está ignorado por git). Para una prueba puntual también se
pueden definir en la sesión:

```cmd
set NODE_ENV=development
set DB_HOST=127.0.0.1
set DB_PORT=3307
set DB_NAME=basicmarket_autenticacion_mvp
set DB_USER=bm_auth_app
set DB_PASSWORD=<CLAVE_APP>
set DB_TLS=false
set AUTH_RF01_ENABLED=false
```

Claves independientes de firma, intentos y códigos (32 bytes aleatorios en base64url). Generarlas una
vez con Node y guardarlas solo en el gestor de secretos / `.env`:

```cmd
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

```cmd
set AUTH_JWT_KEY=<RESULTADO_1>
set AUTH_ATTEMPTS_KEY=<RESULTADO_3_DIFERENTE>
set AUTH_JWT_ISSUER=basicmarket-auth
set AUTH_JWT_AUDIENCE=basicmarket-web
set AUTH_CODE_KEY=<RESULTADO_2>
set AUTH_CODE_KEY_VERSION=1
set WEB_ORIGIN=http://localhost:3000
set AUTH_DEV_EMAIL_OUTBOX=./.dev-outbox/emails.jsonl
```

El registro público de clientes está implementado como candidato y permanece
**desactivado por defecto**. No habilitarlo hasta completar la verificación
descrita en la sección 7.

```cmd
set AUTH_REGISTRO_CLIENTE_CANDIDATO=false
set DB_REGISTRATION_USER=bm_auth_registro
set DB_REGISTRATION_PASSWORD=<CLAVE_REGISTRO>
```

Con el flag apagado, `POST /api/auth/register` responde **503**; el resto del
login y las sesiones conservan su comportamiento.

---

## 5. Crear administrador y cajero iniciales

**Pendiente:** no ejecutar todavía; requiere validación previa del esquema,
permisos y autorización para crear las cuentas de personal.

Con las variables `DB_PROVISION_*` definidas (cuenta `bm_auth_provision`), el
script pide los datos y la contrasena de forma interactiva; no acepta
contrasenas por argumento ni las escribe en el repositorio:

```cmd
set DB_PROVISION_USER=bm_auth_provision
set DB_PROVISION_PASSWORD=<CLAVE_PROVISION>
cd Backend
node scripts/crear-personal.js
```

El script genera el hash bcrypt (coste 12) y registra auditoría. No existe
contrasena predeterminada. Repetir para el cajero.

Alternativa sin conexión (solo si se prefiere SQL manual): generar el hash y
pegarlo en un `INSERT` revisado, evitando dejar el hash en el historial.

---

## 6. Arrancar y comprobar

Dos terminales:

```cmd
cd Backend
npm run dev:auth
```

```cmd
cd Backend
npm run dev:gateway
```

Comprobaciones:

```cmd
curl -i http://127.0.0.1:4001/health
curl -i http://127.0.0.1:4001/ready
curl -i http://127.0.0.1:4000/health
```

Con el frontend web:

```cmd
cd AdminWeb
npm run dev
```

Tras resolver los bloqueos y obtener autorización para habilitar el servicio,
abrir `http://localhost:3000`, iniciar sesión con el administrador o cajero
creado. Cada rol debe llegar a su panel. Probar también:

- contraseña incorrecta (401 genérico, sin revelar si el correo existe);
- cierre de sesión (revoca la sesión y borra cookies);
- acceso directo a `/administrador` con rol cajero (debe denegarse);
- expiración/renovación (el token dura 15 minutos; la sesión máxima 8 horas).

---

## 7. Registro de clientes RF-01 (etapa 4.2, candidato)

El alta está implementada y conectada por Gateway, pero **desactivada por
defecto y sin validar en MySQL real**. No ejecutar estos comandos todavía.
La cuenta se crea activa con `correo_verificado_en = NULL`; no se generan
códigos ni se envía correo. La verificación de correo sigue siendo un requisito
futuro. El personal conserva su política de correo verificado.

Contrato: `POST /api/auth/register` con exactamente
`{nombre, apellido, correo, telefono, contrasena}`. Responde 201 genérico tanto
para alta como para correo duplicado, 400 por datos inválidos, 429 por límite
global y 503 si el candidato está cerrado o falla una dependencia. No inicia
sesión ni crea cookies.

### 7.1 Respaldo previo (no ejecutado)

Detener Autenticación y Gateway. Usar una cuenta de solo lectura revisada:

```cmd
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqldump.exe" --no-defaults --host=127.0.0.1 --port=3307 --user=USUARIO_RESPALDO --password --single-transaction --skip-lock-tables --no-tablespaces --routines --events --triggers --databases basicmarket_autenticacion_mvp > "C:\RUTA_PRIVADA\auth-antes-rf01-20261206.sql"
```

Comprobar que el archivo existe, no está vacío y contiene `CREATE TABLE`.
Conservarlo fuera del repositorio.

### 7.2 Esquema, cuenta y permisos (MySQL 8.4)

Si la base **no existe**, crear el esquema en este orden:

```sql
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/00-base.sql;
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/01-esquema.sql;
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/02-roles.sql;
```

Si la base ya existe, **no volver a ejecutar** `01-esquema.sql` ni
`02-roles.sql`. Verificar primero que existen la clave única y los triggers:

```sql
USE basicmarket_autenticacion_mvp;
SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = 'basicmarket_autenticacion_mvp'
  AND TABLE_NAME = 'usuarios' AND INDEX_NAME = 'uq_usuarios_correo';
SELECT TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE FROM information_schema.TRIGGERS
WHERE TRIGGER_SCHEMA = 'basicmarket_autenticacion_mvp';
SELECT correo_normalizado, COUNT(*) FROM usuarios
GROUP BY correo_normalizado HAVING COUNT(*) > 1;
```

Detenerse si falta `uq_usuarios_correo`, falta alguno de los triggers
`trg_usuarios_registro_solo_cliente` o `trg_credenciales_registro_solo_cliente`,
o hay correos duplicados. No improvisar `ALTER TABLE` ni borrar filas.

Crear la identidad de registro solo si no existe, con una contraseña propia:

```sql
SELECT User, Host FROM mysql.user WHERE User = 'bm_auth_registro';
CREATE USER 'bm_auth_registro'@'127.0.0.1' IDENTIFIED BY '<CLAVE_REGISTRO_FUERTE>';
```

Aplicar los permisos mínimos revisados y comprobarlos:

```sql
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/base-datos-mvp/03-permisos.sql;
SHOW GRANTS FOR 'bm_auth_registro'@'127.0.0.1';
SHOW GRANTS FOR 'bm_auth_app'@'127.0.0.1';
```

`bm_auth_registro` debe tener solo `SELECT` de roles y de la identidad mínima
de usuarios, `INSERT` de usuarios, credenciales y auditoría, sin `UPDATE`,
`DELETE`, privilegios globales ni `GRANT OPTION`. No reutilizar una cuenta con
privilegios heredados.

Prueba negativa con `bm_auth_registro` (debe fallar con ERROR 1644):

```sql
-- Rol privilegiado: debe ser rechazado por el trigger.
INSERT INTO usuarios (rol_id, nombre, apellido, correo_normalizado, telefono, habilitado, creado_en, actualizado_en)
VALUES ((SELECT id FROM roles WHERE codigo = 'administrador'), 'Prueba', 'Bloqueada',
        'bloqueada@example.invalid', '0000000000', TRUE, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6));

-- Correo ya verificado: debe ser rechazado por el trigger.
INSERT INTO usuarios (rol_id, nombre, apellido, correo_normalizado, telefono, correo_verificado_en, habilitado, creado_en, actualizado_en)
VALUES ((SELECT id FROM roles WHERE codigo = 'cliente'), 'Prueba', 'Verificada',
        'verificada@example.invalid', '0000000000', UTC_TIMESTAMP(6), TRUE, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6));
```

Si alguna inserción funciona, detener la activación.

### 7.3 Variables de entorno (CMD)

Definir en la sesión de Autenticación y Gateway, o en el `.env` real no
versionado. Los secretos deben ser propios y no escribirse en el repositorio.

```cmd
set NODE_ENV=development
set AUTH_RF01_ENABLED=true
set AUTH_LOCAL_LOOPBACK_ONLY=true
set AUTH_REGISTRO_CLIENTE_CANDIDATO=true
set DB_REGISTRATION_USER=bm_auth_registro
set DB_REGISTRATION_PASSWORD=<CLAVE_REGISTRO_FUERTE>
set AUTH_JWT_KEY=<CLAVE_JWT_32_BYTES_BASE64URL>
set AUTH_ATTEMPTS_KEY=<CLAVE_INTENTOS_32_BYTES_BASE64URL>
set AUTH_JWT_ISSUER=basicmarket-auth
set AUTH_JWT_AUDIENCE=basicmarket-web
```

Todas las instancias deben compartir base y `AUTH_ATTEMPTS_KEY`; cambiarla
reinicia la ventana del límite. En este candidato el flag solo tiene efecto en
desarrollo con loopback. Gateway necesita `AUTH_RF01_ENABLED=true` para
reenviar la ruta.

### 7.4 Activación controlada y comprobaciones (no ejecutado)

Reiniciar Autenticación y Gateway. Probar primero el alta:

```cmd
curl -i -X POST http://127.0.0.1:4000/api/auth/register -H "Content-Type: application/json" -d "{\"nombre\":\"Ana\",\"apellido\":\"Prueba\",\"correo\":\"ana@example.invalid\",\"telefono\":\"0991234567\",\"contrasena\":\"ClavePrueba123\"}"
```

Esperado: **201** `{"mensaje":"Registro recibido. Puedes intentar iniciar sesión."}`.
Repetir la misma solicitud: misma respuesta, sin revelar duplicado. Superar 30
solicitudes en 15 minutos: **429** genérico. Con el flag apagado: **503**.

Comprobar la cuenta sin verificar y el hash:

```sql
SELECT id, correo_normalizado, habilitado, correo_verificado_en
FROM usuarios WHERE correo_normalizado = 'ana@example.invalid';
SELECT LEFT(hash_bcrypt, 7) AS prefijo, LENGTH(hash_bcrypt) AS longitud
FROM credenciales WHERE usuario_id = (SELECT id FROM usuarios WHERE correo_normalizado = 'ana@example.invalid');
SELECT accion, resultado, ocurrido_en FROM auditoria_autenticacion ORDER BY id DESC LIMIT 5;
```

Esperado: `habilitado = 1`, `correo_verificado_en = NULL`, prefijo `$2b$12$` (o
`$2a$12$`/`$2y$12$`), longitud 60 y auditoría `registro_cliente`. Iniciar sesión
por Gateway y consultar la sesión; el cliente debe entrar sin verificación y el
personal no verificado debe seguir rechazado.

Para el móvil, activar el acceso “Crear cuenta” requiere cambiar
`registroCandidatoVisible` a `true` en
`Frontend/lib/screens/login_screen.dart` y recompilar el APK; no se hizo en esta
etapa.

### 7.5 Desactivación y recuperación

Detener los servicios y reiniciar con:

```cmd
set AUTH_REGISTRO_CLIENTE_CANDIDATO=false
```

El alta vuelve a responder 503 y los clientes no verificados dejan de poder
iniciar o renovar sesión. No se borran usuarios, credenciales ni auditoría. Para
revertir el esquema se requiere autorización humana y el respaldo de 7.1; no
ejecutar `DROP DATABASE`, `TRUNCATE` ni `DELETE` masivos.

---

## 8. Reversión / diagnóstico

No borrar la base ni las cuentas sin autorización. Para diagnóstico:

```sql
SELECT id, correo_normalizado, habilitado, correo_verificado_en FROM usuarios;
SELECT id, usuario_id, creada_en, expira_en, revocada_en FROM sesiones ORDER BY creada_en DESC LIMIT 10;
SELECT accion, resultado, ocurrido_en FROM auditoria_autenticacion ORDER BY id DESC LIMIT 20;
```

Si un paso falla, detenerse, conservar el mensaje de error y solicitar una
decisión de recuperación. No ejecutar `DROP DATABASE`, `TRUNCATE` ni `DELETE`
masivos como forma de reintentar.
