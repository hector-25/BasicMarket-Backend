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

El registro público permanece bloqueado en código; no habilitarlo mediante variables.

```cmd
set AUTH_REGISTRATION_ENABLED=false
set DB_REGISTRATION_USER=bm_auth_registro
set DB_REGISTRATION_PASSWORD=<CLAVE_REGISTRO>
```

El backend responde **503** y no emite credenciales hasta resolver el bloqueo.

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

## 7. Registro y verificación de clientes (desarrollo)

El registro está bloqueado en código incluso con `AUTH_REGISTRATION_ENABLED=true`.
No ejecutar este flujo hasta validar sus permisos y autorizar su habilitación.
El correo es simulado: no se envía nada. El código de verificación se escribe
en `Backend/.dev-outbox/emails.jsonl` (solo `NODE_ENV=development`). Ese archivo
es local, está ignorado por git y no debe usarse en producción.

Flujo de prueba:

```cmd
curl -i -X POST http://127.0.0.1:4000/api/auth/register -H "Content-Type: application/json" -d "{\"nombre\":\"Ana\",\"apellido\":\"Perez\",\"correo\":\"ana@example.invalid\",\"telefono\":\"0999999999\",\"contrasena\":\"ClaveSegura123\"}"
```

Leer el código en `.dev-outbox/emails.jsonl` y confirmar:

```cmd
curl -i -X POST http://127.0.0.1:4000/api/auth/email-verifications/confirm -H "Content-Type: application/json" -d "{\"correo\":\"ana@example.invalid\",\"codigo\":\"<CODIGO>\"}"
```

Después del registro, el cliente **no** puede iniciar sesión en el panel web:
el acceso web es solo para administrador y cajero. La app móvil consumirá los
mismos endpoints cuando se integre.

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
