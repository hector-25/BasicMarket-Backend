# NO EJECUTAR — diseño de seguridad RF-01 y bloqueos

La opción A está aprobada únicamente para diseño. `003-procedimiento-borrador.sql`
es pseudocódigo SQL comentado, no se incluye en FILES ni puede ejecutarse como
migración. No hay endpoint, backend, tabla nueva, credencial ni concesión creada.

## Registro y transacción

Solo el backend valida y normaliza entradas, rechaza rol recibido, aplica bcrypt
sin truncar y genera código aleatorio y HMAC versionado fuera de MySQL. La llamada
usa parámetros enlazados, nunca interpolación; el procedimiento busca `cliente`
por código, sin aceptar rol ni usar ID fijo. La FK y unicidad son defensas
adicionales, no autorización. Se proyecta conexión exclusiva sin transacción previa.
La rutina inicia su propia transacción, inserta usuario, credencial, verificación,
solicitud de envío y auditoría de éxito; genera UTC y vencimiento de 15 minutos.
Un handler interno hace ROLLBACK y RESIGNAL ante error, COMMIT solo al final y
OUT únicamente tras éxito. La auditoría de fallos usa canal independiente sujeto
a disponibilidad, sin garantía de persistencia ni secretos o datos personales.
El correo solo
puede enviarse tras COMMIT confirmado. Una respuesta perdida a COMMIT requiere
reconciliación humana/protocolo futuro; no repetir ni enviar ciegamente. La
entrega confiable sin transacción distribuida y protección de HMAC para reenvío
quedan pendientes; no se propone outbox ni garantía de entrega inventada.

**Bloqueo:** antes del ámbito del handler y de START debe verificarse que no hay
transacción ajena; ante incertidumbre rechazar sin COMMIT ni ROLLBACK ajeno. No
se ha establecido una comprobación fiable: 003 es pseudocódigo no implementable.
START TRANSACTION confirmaría implícitamente trabajo previo; autocommit=1 no
lo excluye. No afirmar atomicidad operacional hasta resolver y ensayar el diseño.
Un usuario malicioso con EXECUTE puede generar registros cliente arbitrarios;
las validaciones, límites y confianza en la identidad de servicio son esenciales.

## Matriz propuesta, no concesiones

| Identidad | Acceso previsto | Exclusiones y cautelas |
|---|---|---|
| Registro público dedicado | Solo EXECUTE sobre registrar_cliente | Sin acceso directo a tablas, DDL, GRANT, roles amplios o PROXY. |
| DEFINER dedicado | SELECT id/codigo roles; INSERT columnas utilizadas en cinco tablas; EXECUTE rutina propia | Sin UPDATE, DELETE, privilegios administrativos ni roles amplios; ACCOUNT LOCK propuesto, no creado. |
| Otras operaciones RF-01 | Identidades separadas aún no definidas | Sin INSERT usuarios ni UPDATE rol_id/habilitado o rutas indirectas de elevación; revisar permisos efectivos. |
| Migrador temporal | DDL y registro mínimo por etapa, revisión humana | Separado de app y definer; revocar después. CREATE ROUTINE y SET_ANY_DEFINER podrían ser necesarios; determinar mínimo en ensayo. |
| Auditor humano | Lectura de metadatos, concesiones y auditoría con alcance aprobado | Identidad separada; sin exportar secretos o datos personales. |
| Personal administrativo futuro | No definida | Sin vía activa de INSERT usuarios o cambio de rol; nuevo contrato, identidad y aprobación separados. |

INSERT mínimo propuesto para DEFINER: usuarios(rol_id,nombre,apellido,
correo_normalizado,telefono,creado_en,actualizado_en); credenciales(usuario_id,
hash_bcrypt,cambiado_en); verificaciones_email(usuario_id,codigo_hmac,
clave_hmac_version,creado_en,expira_en); envios_verificacion(usuario_id,
verificacion_id,solicitado_en); auditoria_autenticacion(actor_usuario_id,
sujeto_usuario_id,accion,resultado,motivo,correlacion_id,ocurrido_en). Verificar
FK, privilegios de columnas y efectos de triggers en ensayo autorizado.

Auditar permisos efectivos globales, por esquema, tabla y columna, roles activos,
obligatorios e indirectos, PROXY y otras cuentas utilizadas por el servicio. Un
grant parcial no revoca privilegios más amplios; comparar SHOW GRANTS, información
de roles y visibilidad administrativa. La app no lee auditoría ni versiones.
Esta matriz es una cota de propuesta, no listado validado de privilegios exactos;
los permisos mínimos para cada sentencia y columna requieren ensayo autorizado.

## Fuente oficial y diferencias relevantes

* [Commit implícito](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html): START TRANSACTION confirma la transacción actual; no hay anidamiento.
* [Eventos actuales de transacción](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-events-transactions-current-table.html): STATE corresponde al último evento monitorizado; ausencia de fila no demuestra ausencia de transacción, pues instrumentación o consumidores pueden estar deshabilitados o filtrados. [Configuración de eventos](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-transaction-tables.html). No se ha demostrado una verificación fiable dentro de la rutina para START sin DML, XA, visibilidad y autocommit desactivado; queda bloqueada.
* [Objetos DEFINER MySQL 8.4](https://dev.mysql.com/doc/refman/8.4/en/stored-objects-security.html): invocador necesita EXECUTE, definer también necesita EXECUTE y permisos del cuerpo; no usar root ni objetos huérfanos. SET_ANY_DEFINER para elegir otra cuenta. Roles por defecto y activate_all_roles_on_login afectan privilegios efectivos.
* [Bloqueo de cuentas](https://dev.mysql.com/doc/refman/8.4/en/account-locking.html): ACCOUNT LOCK impide conexión directa, no ejecución de objetos DEFINER ni acceso por PROXY. Prohibir PROXY y revisar que el definer exista. validate_password puede impedir cuenta sin contraseña incluso bloqueada.
* [Opciones cliente](https://dev.mysql.com/doc/refman/8.4/en/mysql-command-options.html): --force continúa tras errores; --skip-reconnect evita reconexión; --defaults-file todavía lee login paths, por lo que se necesita --no-login-paths. --commands se introdujo en 8.4.6; --binary-mode conserva delimiter y charset. Confirmar compatibilidad exacta de flags y salida en versión instalada; no confiar en nombres parecidos MariaDB.
* [Expresiones regulares](https://dev.mysql.com/doc/refman/8.4/en/regexp.html): ICU no admite cadenas binarias; CAST explícito a CHAR en guardia. La semántica real de variables/colaciones y errores debe ensayarse, no se ha validado.

## Ejecutor: bloqueo y amenazas

`main()` queda deshabilitado incondicionalmente. La construcción de lotes valida
el SHA-256 aprobado explícitamente sobre los bytes de guardia que decodifica e
incorpora; sigue siendo solo prototipo y no valida procedencia/ACL del ejecutable,
configuración o CA; `configparser` no replica completamente el parser MySQL
(comillas, escapes, duplicados y opciones). La verificación por ruta/hash antes
de apertura deja TOCTOU: un atacante puede sustituir ejecutable, config, CA o
archivos entre comprobación y uso. Resolver mediante directorios controlados,
ACL Windows y propietarios revisados, binario oficial firmado y hash confirmado
independientemente, CA confiable, hostname y VERIFY_IDENTITY, snapshot
inmutable de bytes y control de cambios concurrentes; validar los detalles para
Windows antes de diseñar reactivación. Evitar exponer stderr o secretos. Hash
aprobado de cada archivo, incluida guardia, debe compararse sobre exactamente
los bytes empleados; hash por sí solo no protege contra sustitución posterior.
No interpretar una aprobación de diseño como habilitación de este ejecutor.

002 exige roles vacíos y al éxito inserta cuatro: ante datos previos, incluso
correctos, detiene; no modifica ni borra roles. La barrera existe solo dentro del
prototipo, el archivo 002 solo no la impone. No cambiar 002 histórico sin
decisión sobre compatibilidad y hashes; un guard marker no es protección frente
a SQL directo. Conservar línea base roles/versiones y resolver manualmente
cualquier estado previo; nunca borrar o reinsertar para superar la barrera.

## Decisiones bloqueantes

1. Verificación fiable de ausencia de transacción previa, envío posterior y
   recuperación de COMMIT incierto.
2. Cuenta/host DEFINER, aprovisionamiento, identidad migradora, privilegios exactos,
   política de PROXY/roles y auditoría de identidad/acciones fallidas.
3. Cliente MySQL exacto, verificación de firma/ACL/CA, parser confiable, TOCTOU,
   cadena de aprobación del hash y control de salida; autorización separada de ensayo.
4. HMAC, retención, límites, Unicode, restauración y estrategia de evidencia sin secretos.
