# Catálogo MVP: secuencia manual pendiente de revisión

**No se ha ejecutado SQL.** Estos comandos son para una base nueva y aislada;
requieren autorización del operador. Si la base o cuenta ya existe, detenerse:
no ejecutar encima, borrar ni reutilizar cuentas. El SQL y los GRANT candidatos
no se han probado en MySQL real. No imprimir contraseñas ni compartir capturas
de ellas; verificar el historial y las políticas de seguridad del cliente MySQL.

## 1. Comprobar destino y crear esquema

En CMD, desde la carpeta raíz del proyecto, abrir el cliente administrativo con
contraseña interactiva (reemplazar `ADMIN_REVISADO` por la cuenta permitida):

```cmd
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --no-defaults --host=127.0.0.1 --port=3307 --user=ADMIN_REVISADO --password
```

Dentro de MySQL:

```sql
SELECT @@version, @@port, @@hostname;
SELECT SCHEMA_NAME FROM INFORMATION_SCHEMA.SCHEMATA
WHERE SCHEMA_NAME = 'basicmarket_catalogo_mvp';
```

Continuar **solo** si la versión y el puerto son los esperados y no existe la
base. El archivo crea la base y las seis tablas; no es idempotente ni modifica
la base de Auth. Detenerse ante cualquier error y no repetir a ciegas:

```sql
SOURCE C:/Users/LENOVO/Desktop/BasicMarket_documentacion_3_archivos/Backend/catalogo/sql/001_esquema.sql;
USE basicmarket_catalogo_mvp;
SHOW TABLES;
```

Se esperan `categorias`, `productos`, `favoritos`, `inventario`, `movimientos`
y `auditoria`. La tabla de favoritos solo prepara datos: no habilita la API.

## 2. Cuenta y privilegios candidatos

Solo con autorización específica y después de verificar que la cuenta no existe,
el operador puede crear una identidad nueva, distinta de las cuentas Auth. El
siguiente SQL es una plantilla: sustituir el marcador **de forma privada** por
una clave aleatoria elegida por el operador, sin compartirla en el chat, código,
capturas ni historial. Comprobar primero la política de historial del cliente.
Confirmar con el administrador el host efectivo (`127.0.0.1` o `localhost`).

```sql
CREATE USER 'bm_catalogo_app'@'127.0.0.1' IDENTIFIED BY '<CLAVE_ELEGIDA_PRIVADAMENTE>';
```

Los GRANT por columnas están **comentados** en
`Backend/catalogo/sql/003_permisos_candidatos.sql`. El operador debe revisarlos,
adaptar el usuario y host a la cuenta creada y ejecutarlos manualmente con
autorización; `SOURCE` de ese archivo por sí solo **no concede permisos**. No
dar privilegios sobre Auth ni sobre favoritos. Para la cuenta y host del ejemplo,
esta es la plantilla equivalente, pendiente de revisión y autorización:

```sql
GRANT SELECT (id,nombre,activa), INSERT (nombre,activa), UPDATE (nombre,activa)
  ON basicmarket_catalogo_mvp.categorias TO 'bm_catalogo_app'@'127.0.0.1';
GRANT SELECT (id,codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo),
  INSERT (codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo),
  UPDATE (nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo)
  ON basicmarket_catalogo_mvp.productos TO 'bm_catalogo_app'@'127.0.0.1';
GRANT SELECT (producto_id,disponible,reservado),
  INSERT (producto_id,disponible,reservado), UPDATE (disponible)
  ON basicmarket_catalogo_mvp.inventario TO 'bm_catalogo_app'@'127.0.0.1';
GRANT SELECT (id,producto_id,tipo,cantidad,motivo,actor_id,fecha),
  INSERT (producto_id,tipo,cantidad,motivo,actor_id,anterior,posterior)
  ON basicmarket_catalogo_mvp.movimientos TO 'bm_catalogo_app'@'127.0.0.1';
GRANT INSERT (actor_id,accion,entidad,entidad_id,antes,despues,motivo)
  ON basicmarket_catalogo_mvp.auditoria TO 'bm_catalogo_app'@'127.0.0.1';
```

Después comprobar:

```sql
SHOW GRANTS FOR 'bm_catalogo_app'@'127.0.0.1';
```

Verificar que no haya roles heredados, privilegios globales, `GRANT OPTION` ni
`DELETE`; comprobar con la cuenta de catálogo las lecturas y bloqueos
`SELECT ... FOR UPDATE` en MySQL 8.4 antes de habilitar. Si hay 1142, detenerse
y revisar el privilegio concreto; no conceder permisos amplios a ciegas.

## 3. Datos opcionales y ejecución

`002_demo.sql` contiene arroz, leche y aceite ficticios con stock cero. Es solo
para una base nueva de demostración y omite auditoría inicial; revisar cada
sentencia y su `COMMIT` antes de ejecutarlo. El cliente MySQL puede continuar
con el archivo tras un error: ante cualquier error no permitir el `COMMIT` y
ejecutar `ROLLBACK`; no usarlo en producción.

En configuración privada del operador, establecer `CATALOGO_ENABLED=true`,
`CATALOGO_DB_HOST=127.0.0.1`, `CATALOGO_DB_PORT=3307`,
`CATALOGO_DB_USER=bm_catalogo_app` y la contraseña privada correspondiente.
`DB_USER` debe seguir configurado y ser distinto; `WEB_ORIGIN` debe coincidir
exactamente con el origen web. No publicar ni copiar el archivo privado.

En terminales separadas, desde `Backend/`:

```cmd
npm run dev:auth
```

```cmd
npm run dev:gateway
```

```cmd
npm run dev:catalogo
```

Desde `AdminWeb/`: `npm run dev`; abrir `http://127.0.0.1:3000`. Con sesión de
administrador comprobar creación/edición/desactivación, categorías, entrada,
salida, ajuste con motivo y movimientos; con cajero comprobar consulta y rechazo
de escritura. Confirmar en la base stock y auditoría, y probar concurrencia y
rollback con datos de prueba autorizados. `/health` solo confirma el proceso,
no acredita conexión, permisos ni atomicidad. No considerar listo el módulo
hasta ejecutar estas pruebas reales. No reintentar automáticamente una escritura
si se desconoce el resultado del COMMIT.
