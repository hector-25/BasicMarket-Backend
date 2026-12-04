# Validación manual aislada RF-01 — resultados comunicados

Estos archivos son exclusivamente de prueba. No son migraciones ni autorización para implementar el servicio, conectar aplicaciones o tocar otras bases. El agente no se conectó ni ejecutó SQL. El DDL reproduce las diez tablas del borrador; no crea bases, cuentas ni privilegios. La base de prueba y sus tablas permanecerán tras la ejecución; no se incluye limpieza destructiva.

## Resultados comunicados por el usuario

El usuario informó una ejecución manual en MySQL Community Server **8.4.13**, puerto **3307**, sobre `basicmarket_autenticacion_test`. El agente no presenció ni verificó independientemente las salidas:

| Comprobación | Resultado comunicado |
|---|---|
| `01-esquema.sql` | `BASE_VACIA` |
| `02-integridad.sql` | fixture relacionado = 1; comprobación posterior al rollback = 0 |
| Metadatos | 10 tablas, 10 PK, 10 FK, 18 CHECK y 34 índices; InnoDB y `utf8mb4_0900_bin` |
| PN01: duplicado | error 1062 |
| PN02: FK inexistente | error 1452 |
| PN03: CHECK de fechas | error 3819 |
| PN04: FK compuesta | error 1452 |
| PN05: rollback | las diez tablas con cero registros |

Son resultados reportados, no una validación integral del esquema ni de seguridad; el conteo de metadatos no verifica por sí solo todas las definiciones. La siguiente etapa es solo una [propuesta pendiente de aprobación](propuesta-base-definitiva.md).

## Preparación del administrador

1. Crear manualmente **solo** `basicmarket_autenticacion_test`, vacía y aislada, con conjunto `utf8mb4` y cotejamiento predeterminado `utf8mb4_0900_bin`. La creación manual no forma parte del script. Si ya existe o contiene objetos, detenerse y no borrar ni modificar nada; consultar al responsable. El cotejamiento es importante para la unicidad binaria del correo.
2. Comprobar que se trata de MySQL Community Server 8.4.13 en `127.0.0.1:3307`, no XAMPP/MariaDB. Usar el cliente MySQL 8.4 existente, no instalar nada; la ruta al ejecutable `mysql.exe` puede variar.
3. Desde **cmd.exe**, ubicado en la raíz del proyecto, ejecutar por separado los siguientes comandos. Sustituir la ruta del ejecutable por la propia, si no está en PATH. `-p` solicita la contraseña de forma interactiva; no escribirla en el comando, archivos ni documentación. No usar `--force`, `source` interactivo ni redirigir la salida a archivos con información sensible.

```cmd
mysql --protocol=TCP --host=127.0.0.1 --port=3307 --user=root -p --batch < Backend\pruebas-rf-01\01-esquema.sql
mysql --protocol=TCP --host=127.0.0.1 --port=3307 --user=root -p --batch < Backend\pruebas-rf-01\02-integridad.sql
```

Ejecutar el segundo comando **solo** si el primero terminó sin errores. El primer script debe mostrar `BASE_VACIA`; comprueba tablas/vistas, rutinas y eventos antes de crear. No ejecutar simultáneamente con otros procesos sobre la base: hay una ventana entre la comprobación y el DDL. Si la base no está vacía, la sentencia preparada falla intencionalmente antes de crear tablas. En modo batch y sin `--force`, el cliente debe detenerse ante ese error. El DDL MySQL hace confirmaciones implícitas: ante un error posterior pueden quedar algunas tablas creadas. Detenerse y pedir decisión humana; no reintentar, modificar ni borrar automáticamente. La precomprobación depende de que root pueda ver todos los objetos.

El segundo comando debe mostrar `fixture_relacionado` con `esperado_1 = 1` y `rollback_fixture` con `esperado_0 = 0`. Valores distintos o cualquier error son fallo; los nombres no son aserciones automáticas. Si se interrumpe la conexión durante la transacción InnoDB, se revierte; el DDL y los valores de AUTO_INCREMENT no se revierten. La prueba usa identificadores y valores sintéticos, no contraseñas o tokens. Antes de ejecutar confirmar que no existan datos de terceros en las tablas; está diseñada para el esquema recién creado y vacío.

## Inspección de metadatos

Después de que el administrador haya creado el esquema de prueba y el primer comando haya terminado sin errores, puede consultar sus metadatos, desde `cmd.exe` en la raíz del proyecto:

```cmd
mysql --protocol=TCP --host=127.0.0.1 --port=3307 --user=root -p --batch < Backend\pruebas-rf-01\03-metadatos.sql
```

La contraseña se introduce solo en el aviso interactivo. El archivo contiene únicamente consultas `SELECT` a `INFORMATION_SCHEMA`, filtradas al esquema de prueba; no selecciona ni modifica datos de aplicación. Revisar la salida manualmente contra `01-esquema.sql`. Del borrador se esperan **10 tablas base**, **10 PK**, **10 FK** y **18 CHECK**; el conteo es por restricción, no por columnas. Confirmar nombres, InnoDB, cotejamientos, acciones y orden de columnas. En particular, las FK `fk_envio_verificacion_usuario` y `fk_envio_recuperacion_usuario` deben aparecer con dos filas cada una, en el orden declarado. Revisar también unicidad y componentes de cada índice, incluidos los índices que MySQL pudiera crear automáticamente.

Un conteo correcto no garantiza que los nombres, columnas, expresiones, cotejamientos ni reglas coincidan; estas consultas no son aserciones automáticas. Un resultado vacío o incompleto puede indicar esquema inexistente, DDL parcial o visibilidad insuficiente de metadatos, y no es una aprobación. El estado `ENFORCED` y las definiciones visibles no sustituyen las pruebas negativas de aplicación efectiva ni validan comportamiento, concurrencia o seguridad. El agente no ejecutó el script ni verificó su salida.

## Pruebas negativas manuales independientes

**Estado:** resultados manuales comunicados arriba para duplicado, FK simple y compuesta, CHECK y rollback; sin verificación independiente del agente. No abarcan todas las restricciones.

Tras completar los dos scripts sin errores, abrir una conexión interactiva al mismo servidor con `mysql --protocol=TCP --host=127.0.0.1 --port=3307 --user=root -p`. Ejecutar los bloques en el orden indicado, en esa única sesión. Cada sentencia negativa se introduce **por separado**, sin `INSERT IGNORE` ni `--force`; verificar el error y continuar manualmente. Si alguna inserción inesperadamente tiene éxito o produce otro error, anotarlo como fallo y ejecutar `ROLLBACK` inmediatamente. No salir sin `ROLLBACK`. Estas pruebas no requieren procedimientos persistentes.

```sql
USE basicmarket_autenticacion_test;
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION';
START TRANSACTION;
INSERT INTO roles (codigo) VALUES ('rol_fixture_negativo');
SET @rol = LAST_INSERT_ID();
INSERT INTO usuarios (rol_id,nombre,apellido,correo_normalizado,telefono,creado_en,actualizado_en)
VALUES (@rol,'Prueba','Ejemplo','negativo@example.invalid','000','2026-01-01','2026-01-01');
SET @usuario = LAST_INSERT_ID();
```

1. Duplicado de correo: se espera error **1062** (`uq_usuarios_correo`).

```sql
INSERT INTO usuarios (rol_id,nombre,apellido,correo_normalizado,telefono,creado_en,actualizado_en)
VALUES (@rol,'Otro','Ejemplo','negativo@example.invalid','000','2026-01-01','2026-01-01');
```

2. FK inexistente: se espera error **1452** (`fk_credencial_usuario`). El id cero no es generado en este escenario.

```sql
INSERT INTO credenciales (usuario_id,hash_bcrypt,cambiado_en) VALUES (0,REPEAT('x',60),'2026-01-01');
```

3. CHECK de fechas: se espera error **3819** (`ck_usuario_fechas`).

```sql
UPDATE usuarios SET actualizado_en='2025-01-01' WHERE id=@usuario;
```

4. FK compuesta: crear verificación para el primer usuario y otro usuario válido; intentar asociar al segundo el envío del primero. Se espera error **1452** (`fk_envio_verificacion_usuario`).

```sql
INSERT INTO verificaciones_email (usuario_id,codigo_hmac,clave_hmac_version,creado_en,expira_en)
VALUES (@usuario,UNHEX(REPEAT('00',32)),1,'2026-01-01','2026-01-02');
SET @verificacion = LAST_INSERT_ID();
INSERT INTO usuarios (rol_id,nombre,apellido,correo_normalizado,telefono,creado_en,actualizado_en)
VALUES (@rol,'Segundo','Ejemplo','segundo@example.invalid','000','2026-01-01','2026-01-01');
SET @otro = LAST_INSERT_ID();
INSERT INTO envios_verificacion (usuario_id,verificacion_id,solicitado_en)
VALUES (@otro,@verificacion,'2026-01-01');
```

Finalmente, incluso tras un error inesperado, ejecutar:

```sql
ROLLBACK;
SELECT COUNT(*) AS esperado_0 FROM roles WHERE id=@rol;
```

La comprobación debe devolver 0. Registrar resultados y versión observada sin datos sensibles; si falla una sentencia de preparación, detenerse y revertir. No se prueban todas las restricciones ni concurrencia mediante estos casos.

## Alcance y riesgos pendientes

- Los `CHECK`, FK e índices no prueban normalización Unicode, bcrypt, seguridad de HMAC, expiración real, autorización, emisión JWT, límites, transacciones concurrentes o uso único. `hash_bcrypt` acepta texto arbitrario: validar y generar bcrypt corresponde al backend futuro.
- Las pruebas Jest/Supertest, API Gateway, adaptador de correo falso, caídas de servicios, permisos y concurrencia corresponden a una etapa futura autorizada; aquí no se implementaron ni ejecutaron.
- Revisar la evidencia y compatibilidad con el motor antes de aprobar el modelo o cualquier migración. No promocionar este esquema a otra base ni crear cuentas de aplicación sin autorización.
