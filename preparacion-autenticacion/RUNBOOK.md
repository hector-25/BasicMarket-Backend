# Preparación RF-01: propuesta, no autorización de ejecución

## Fase B: comparación aislada, NO EJECUTAR

004 sigue íntegramente comentada, fuera de FILES; 003 no es aplicable y jamás
debe ejecutarse ni registrarse. `main()` permanece incondicionalmente bloqueado.
La función pura `validar_precondiciones_004` compara evidencias suministradas,
no consulta MySQL ni construye SQL ni demuestra procedencia o visibilidad. Exige
destino `basicmarket_auth_sesiones_aislada`, versión 8.4.13, puerto 3307,
usuario@host y UUID autorizados de antemano; los checksums de 000, 001 y 002
se suministran por canal independiente. Los registros 001 y 002 deben estar
aplicados; 000 puede no tener registro por ser inicialización especial. Si está
presente, se exige conservadoramente aplicada y con su checksum aprobado.
No obtiene valores autorizados desde la base. Rechaza versiones adicionales,
incluidas 003/004, objetos adicionales y discrepancias en el inventario aprobado
de once tablas; los cuatro códigos de rol deben ser exactos. `roles` en 001
no tiene columna de estado: solo se valida estado de versiones, no se inventa.

El inventario es un manifiesto externo de definiciones completas por tabla:
columnas, índices, claves foráneas, CHECK, motor y cotejamiento. Su completitud,
autenticidad, los tipos y definiciones SQL, vistas, rutinas, triggers, eventos y
visibilidad administrativa requieren revisión independiente; comparar mocks no
demuestra integridad SQL ni que un manifiesto sea completo. Se preparó un
recolector aislado con cursor inyectado en `recolector_metadatos.py`: recoge
information_schema y SHOW CREATE, verifica identidad y conexión al inicio y al
fin, rechaza errores y objetos inesperados, y no abre conexiones. Siempre marca
`visibilidad_acreditada=False`: la existencia de una respuesta no acredita
privilegios completos, ausencia de objetos invisibles ni instantánea consistente.
No existe integración con la guardia ni comparación automática de definiciones
con un manifiesto aprobado; tampoco existe guardia SQL efectiva para 004.
`guardia.sql` contiene una propuesta 004 íntegramente comentada y no ejecutable:
contrasta identidad de sesión, 001/002, 000 opcional, roles y ausencia de las
tablas candidatas, así como cualquier trigger, rutina o evento del esquema.
Bloquea cualquier registro 003/004 y versiones adicionales; no modifica datos.
Su sintaxis y comportamiento no se han probado en MySQL. Cambió el archivo de
guardia: cualquier aprobación previa de su hash queda obsoleta; no usar el hash
nuevo como autorización ni descomentar. La parte ejecutable histórica no cambió.
La ausencia histórica de registro 000 no se subsana inventando una fila.

Fases C/D pendientes, con autorizaciones separadas: validar UTC del servidor,
privilegios efectivos necesarios para SELECT FOR UPDATE, y pruebas reales en
MySQL aislado de guardia, inventario, permisos, concurrencia y recuperación.
DDL hace commits implícitos: ante DDL parcial, desconexión o COMMIT desconocido,
detener sin rollback ni reintento automático; preservar evidencia y exigir
reconciliación humana autorizada antes de cualquier acción. No se ha ejecutado
SQL ni validado el comportamiento del motor en esta fase.

> **NO EJECUTAR.** `main()` del ejecutor está deshabilitado. La opción A
> sustituye la matriz y el carácter de alternativa no aprobada de las secciones
> históricas inferiores: prevalece `DECISIONES-RF01.md`. Los archivos históricos
> `pruebas/permitidas.sql` y `pruebas/denegadas.sql` no están adaptados a la
> opción A y **no son válidos para ensayarla**. Falta rediseñarlos y validarlos.
> No usar instrucciones manuales inferiores como autorización ni como plan
> operativo; el orden consolidado siguiente es únicamente una lista de revisión.

## Diez etapas consolidadas — lista de revisión, NO EJECUTAR

1. Acordar alcance, contratos, dueño de transacción y pendientes de `DECISIONES-RF01.md`.
2. Obtener autorización humana separada para diseño final y, después, cada ensayo.
3. Aislar entorno nuevo, identificarlo independientemente, planear restauración y exclusión de concurrentes; nunca usar entorno histórico.
4. Revisar cliente, firma, ACL, CA, hostname, VERIFY_IDENTITY, opciones y TOCTOU; el ejecutor permanece bloqueado.
5. Revisar archivos y hashes de 000, 001, 002, futura 003 y guardia; inspeccionar visibilidad completa y estado inicial.
6. Diseñar y aprobar por separado cuentas migrador, definer bloqueado, aplicación y auditor; verificar permisos efectivos sin herencia indebida.
7. Planificar 000 y 001 con inspección exhaustiva y tratamiento humano de DDL parcial; registrar hashes y estados, sin reintentar.
8. Para 002 verificar roles vacíos; preservar cualquier rol existente y detener si hay divergencia. Planificar transacción y evidencia.
9. Solo después de resolver atomicidad y aprobar 003, preparar despliegue y ensayos de privilegios, CHECK y guardia; no usar los scripts antiguos incompatibles.
10. Auditor verifica roles, versiones, estructura, resultados y ausencia de fixture; revocar privilegios temporales, custodiar evidencia sin secretos y solicitar aprobación de cierre.

Planes no ejecutables: `pruebas/matriz-permisos-auditoria.md`,
`pruebas/casos-check.md`, `pruebas/casos-guardia.md` y `pruebas/plan-opcion-a.md`.
El constructor verifica localmente el hash explícitamente aprobado sobre los
bytes de guardia incorporados; no verifica cómo se obtuvo o aprobó dicho hash.
La rama de invocación del cliente es inalcanzable mientras main siga
bloqueado; por ello no se ensayan manejo de errores real, reintentos ni salida de
procesos. Las simulaciones de bloqueo prueban exclusivamente que no se lanza.

Ante errores, desconexión o COMMIT incierto: detener, no reintentar ni reparar
automáticamente; inspección humana y autorización separada. Ninguna etapa ha
sido ejecutada aquí.

**Revisión incompleta: no ejecutar estos archivos.** El ejecutor y la guardia
son prototipos sin prueba real; las pruebas de permisos se adaptaron de forma
estática, pero no se ejecutaron ni validaron en MySQL. El ejecutor no integra
estas pruebas: falta un procedimiento controlado para parar ante resultados
inesperados en la misma sesión. Las instrucciones históricas quedan subordinadas al
apartado «Ejecutor propuesto» y no autorizan ejecución. El conteo estático actual es 19 CHECK y 10 FK en las diez tablas de
`001`, más 3 CHECK en `000` (22 CHECK en total). No se ha probado su ejecución
en MySQL. El SQL histórico de `../pruebas-rf-01/` permanece sin modificar.

Alcance: diseño y scripts no ejecutados, sin creación de bases, cuentas o concesiones. Fuente de las diez tablas: `../pruebas-rf-01/01-esquema.sql` desde `CREATE TABLE roles`, sin su `USE` ni guardia. El registro es una undécima tabla de infraestructura, no parte de las diez de dominio. RF-01 del DERCAS comprende registro, verificación y sesión; esta propuesta no implementa el servicio ni cambia contratos.

**Bloqueo de autorización inmediata:** antes de ejecutar, un responsable debe aprobar esta matriz, fijar la versión de MySQL, revisar cada script, los privilegios efectivos y las decisiones pendientes, y autorizar por separado aprovisionamiento, ensayo y migración final. Rechazar la ejecución ante cualquier inconsistencia, visibilidad incompleta o duda. No usar ni modificar `basicmarket_autenticacion_test`, XAMPP ni otras bases. No conectarse desde esta tarea. La base final y la base aislada deben existir previamente por aprovisionamiento humano independiente; aquí no se incluyen instrucciones SQL de creación de base/identidad/grants.

## Identidades propuestas y matriz histórica de aplicación

**Sustituida íntegramente para opción A:** la identidad exclusiva de registro
tiene solo EXECUTE; DEFINER y otras identidades separadas se detallan en
`DECISIONES-RF01.md`. La tabla y texto siguientes son históricos, no concesiones
ni alternativas vigentes. La precondición de ausencia de transacción previa sigue
sin solución verificable: START puede confirmar trabajo ajeno y autocommit=1 no
basta. No invocar ni habilitar 003. Correo solo tras COMMIT confirmado; ante
resultado incierto no reenviar ni reintentar. Auditoría de fallos independiente,
sujeta a disponibilidad y sin secretos. Se conserva 002, diez tablas, 19+3
CHECK y ejecutor inhabilitado incondicionalmente.

Un CALL con COMMIT interno no se revierte con rollback externo, incluso si es
una prueba negativa inesperadamente exitosa: exige entorno aislado y tratamiento
previamente aprobado de fixtures. Las instrucciones históricas de rollback DML
inferiores aplican únicamente a DML ordinario, no a dicho CALL.

Root humano, exclusivamente tras aprobación particular, provisiona cuentas separadas, de host restringido, sin privilegios heredados de roles, cuentas anónimas o globales; examina `SHOW GRANTS` y roles activos con herramientas administrativas, incluidas concesiones indirectas. Credenciales efímeras mediante gestor de secretos o mecanismo seguro externo al repositorio; nunca en argumentos, historial, salida, scripts o logs. Activación, revocación y verificación por humano; no compartir identidades. Una cuenta comprometida puede usar todo lo concedido; los roles de negocio no son privilegios SQL.

| Tabla | SELECT | INSERT | UPDATE propuesto |
|---|---|---|---|
| roles | Sí | No | No |
| usuarios | Sí | Sí | `nombre,apellido,correo_normalizado,telefono,correo_verificado_en,actualizado_en` |
| credenciales | Sí | Sí | `hash_bcrypt,cambiado_en` |
| verificaciones_email | Sí | Sí | `intentos_fallidos,consumido_en,invalidado_en` |
| envios_verificacion | Sí | Sí | No |
| sesiones | Sí | Sí | `revocada_en` |
| renovaciones_sesion | Sí | Sí | `utilizada_en,revocada_en` |
| recuperaciones_contrasena | Sí | Sí | `intentos_fallidos,consumido_en,invalidado_en` |
| envios_recuperacion | Sí | Sí | No |
| auditoria_autenticacion | No | Sí | No |
| versiones_esquema | No | No | No |

Sin DELETE, DDL, GRANT, administración ni privilegios globales para `bm_auth_app`. Tampoco UPDATE de `rol_id` ni `habilitado`, sin excepción autoaprobada. INSERT/SELECT por tabla son propuestas, no concesiones aplicadas; reducir columnas de lectura/inserción tras definir consultas reales. Registro público: el backend debe ignorar o rechazar cualquier rol suministrado por el cliente y fijar el rol `cliente` en el servidor. No está implementado. Aunque se restrinja INSERT por columna, `usuarios.rol_id` es obligatorio y no tiene default: si se concede INSERT de esa columna, el grant por sí solo no impide insertar un rol privilegiado; si no se concede, el INSERT actual no puede completarse. Una identidad administrativa separada o un procedimiento almacenado con DEFINER seguro, mínimo privilegio y validación explícita son alternativas futuras sujetas a diseño y aprobación, no implementadas ni concedidas aquí. No hay garantías de integridad de auditoría ante root ni de autenticidad frente a cuenta comprometida. Una política de retención/limpieza futura necesitará identidad y autorización propias; no habilitar DELETE anticipadamente.

Como dirección preferida para evaluación posterior, un procedimiento de registro
con DEFINER de mínimo privilegio y rol cliente fijado internamente limitaría la
elección del rol incluso ante una cuenta de aplicación comprometida; requiere
revisión de seguridad, mantenimiento y pruebas de permisos. Una identidad
separada reduce alcance pero tampoco impide por sí sola que una identidad con
INSERT de `rol_id` elija otro rol. Ninguna alternativa está aprobada ni aplicada.

## Ejecutor propuesto — no autorizado ni validado con MySQL

`ejecutor_controlado.py` solo emplea biblioteca estándar. Pide interactivamente
rutas absolutas al cliente confiable y a un archivo privado externo al proyecto;
el archivo se limita a `[client]` con host, port, user, password opcional,
ssl-mode y ssl-ca, sin inclusiones ni otras secciones; requiere
`VERIFY_IDENTITY`. No pasar secretos en argumentos. El humano protege los ACL
del archivo y su integridad, verifica ejecutable, certificado, host y metadatos
por canal independiente. No se incluye archivo de credenciales. El ejecutor
recibe identidad, UUID, puerto, versión, fase y SHA-256 aprobado sin inferirlos
de la conexión, más confirmación explícita. El hash de 001 se solicita también
para 002. No se admiten SQL u opciones arbitrarias en línea de comandos.

Una invocación crea un solo proceso mysql en lote con el archivo privado como
único archivo de opciones, `--no-login-paths`, `--skip-force`,
`--skip-reconnect` y `--binary-mode`, sin `SOURCE`: guardia, comprobaciones y
una única migración se envían por stdin en la misma sesión. Se comprueba el hash
local antes de componer el lote. Un PREPARE inválido busca forzar terminación
automática del cliente; se debe comprobar este comportamiento en el cliente
exacto durante ensayo autorizado. Ningún resultado aquí lo verifica. Si el
proceso falla o se interrumpe, se detiene y prohíbe reintentar. No se almacena
el lote, pero la configuración de logs del servidor y cliente debe revisarse.

La fase `000` exige ausencia de objetos visibles; `001` exige únicamente la
tabla de registro y una fila `001/en_progreso` con hash aprobado; `002` exige
las once tablas InnoDB, exactamente `001/aplicada` y `002/en_progreso` con sus
hashes y roles vacíos. En 002 el insert, revisión de cuatro roles y actualización
de una fila con `ROW_COUNT()` van en una transacción con COMMIT al final. Para
000 y 001 se deja el cierre y la revisión del esquema al humano; 001 no se marca
aplicada automáticamente. La precondición solo ve objetos que la cuenta puede
ver y no valida todas las definiciones ni privilegios. Auditor humano debe
revisar `inspeccion.sql`, `SHOW GRANTS`, roles activos/heredados y, una vez
existente la tabla, `consulta-versiones.sql` por separado. Se requiere ventana
exclusiva: no hay bloqueo distribuido y persiste TOCTOU.

Las barreras de 000 y 001 evitan ejecución accidental sin el ejecutor, no son
seguridad contra quien pueda modificar el SQL o definir variables de sesión;
002 se mantuvo intacto y puede ejecutarse directamente. Cualquier cliente SQL
con privilegios adecuados puede saltarse toda guardia. No usar `--force` ni
`SOURCE` interactivo: podría continuar tras error. La desconexión sin reconectar
impide seguir en otra sesión pero no revierte DDL ya confirmado; incluso el
resultado de COMMIT puede quedar incierto. La ruta del archivo privado aparece
en argumentos, nunca su contenido. Su lectura y la del cliente son vulnerables
a reemplazo concurrente si el entorno no está protegido.

### Comprobación de CHECK en MySQL 8.4

La [referencia de variables MySQL 8.4](https://dev.mysql.com/doc/refman/8.4/en/server-system-variable-reference.html)
consultada no lista `check_constraint_checks`; no se debe asumir que exista ni
usar `@@check_constraint_checks`, que puede fallar. `SHOW SESSION VARIABLES LIKE`
es diagnóstico y puede devolver cero filas; no demuestra activación de CHECK.
Usar `information_schema.TABLE_CONSTRAINTS.ENFORCED`, comparar definiciones con
`CHECK_CONSTRAINTS` y ensayar rechazos autorizados. La [documentación CHECK](https://dev.mysql.com/doc/refman/8.4/en/create-table-check-constraints.html)
establece ENFORCED por defecto y permite funciones integradas deterministas,
pero no sustituye pruebas concretas de REGEXP_LIKE y TIMESTAMPADD. MySQL CHECK
acepta UNKNOWN; el manejo de desbordamientos de TIMESTAMPADD requiere prueba en
el motor y no se ha validado. Revisar también modo SQL y fechas incompletas. Este análisis
es para MySQL, no se extrapola a otros motores.

`pruebas/casos-guardia.md` enumera los casos futuros con NULL, vacío, valor
incorrecto, sin base, fase y estados. Las pruebas Python sin conexión son solo
estructurales. La cuenta de aplicación no tiene SELECT sobre auditoría ni
versiones: auditor humano separado verifica las once tablas, los cuatro roles,
las dos versiones y ausencia de fixture, incluida auditoría, tras rollback.

## Guardia común y estado esperado

Sin autorización no ejecutar. La conexión y selección de base son decisiones manuales previas: ningún archivo hace `USE` ni reconecta. En cada sesión nueva, humano fija explícitamente `@base_esperada`, `@usuario_esperado` (valor exacto de `CURRENT_USER()`, incluido host), `@uuid_esperado`, `@puerto_esperado`, `@version_esperada` (cadena exacta de `VERSION()`) y `@fase_esperada`, con valores obtenidos y aprobados por canal independiente; nunca inventar UUID. Fase `migracion_final` admite únicamente `basicmarket_autenticacion`; `prueba_aislada` únicamente `basicmarket_auth_permisos_aislada`. No asignar ni reutilizar valores automáticamente desde las variables observadas. Ejecutar `guardia.sql` en la misma sesión inmediatamente antes de cada fase y cada caso individual; todos los valores son obligatorios y el fallo de PREPARE obliga a detener la sesión, sin `--force` ni reemplazar o saltar checks. Revisar también las salidas y los privilegios efectivos. La guardia comprueba identidad y fase declaradas, no el estado del esquema: el humano contrasta previamente el estado esperado específico de la fase con inspección completa y registro, incluidos objetos y versiones, como se detalla abajo; ante visibilidad insuficiente o discrepancia, detener.

La guardia no es autorización, no autentica criptográficamente al servidor ni asegura integridad de conexión: verificar canal y servidor independientemente. Existe TOCTOU entre comprobación y operación, además de cambios de permisos o concurrencia; mantener sesión sin reconexión, exclusión operativa y repetir verificaciones no elimina ese riesgo. La guardia no protege si se ejecuta un archivo directamente o se continúa después de error. No hay DROP ni DELETE automáticos.

Migrador temporal distinto: acceso solo al esquema explícitamente aprobado, `CREATE` y `REFERENCES` necesarios para las tablas/FK, y `SELECT, INSERT, UPDATE` únicamente para `versiones_esquema`; `SELECT, INSERT` para `roles`. Para metadatos, visibilidad suficiente de todos los objetos, columnas, restricciones, rutinas, eventos y triggers; si la cuenta no la tiene, inspección separada por humano privilegiado, sin ampliar a ciegas. El bootstrap crea el registro antes de poder conceder privilegios por tabla; root puede crear/conceder temporalmente lo mínimo por etapa y revocar al terminar. Comprobar requisitos efectivos de MySQL 8.4 para FK y privilegios en ensayo, sin conceder permisos globales por comodidad. No hay GRANT OPTION, gestión de usuarios, DROP, ALTER ni permisos sobre otras bases. Si la implementación requiere algo más, detener y solicitar decisión, no ampliar automáticamente.

## Protocolo manual versionado (NO automatizado)

1. Humano confirma instancia exacta, identidad de servidor, versión MySQL y conexión cifrada apropiada; verifica por canal independiente que es `basicmarket_autenticacion`, no una base de pruebas ni XAMPP. Debe estar previamente creada y vacía, utf8mb4/utf8mb4_0900_bin, con visibilidad administrativa completa. Backup y procedimiento de restauración aprobados, ventana exclusiva y ningún otro actor con DDL/DML. Registrar hash SHA-256 de los archivos aprobados fuera de la base; comprobarlo antes y después. No guardar secretos ni datos personales en evidencia.
2. En la misma sesión revisada, sin reconexión, parametrizar y ejecutar `guardia.sql` y `inspeccion.sql` según la sección anterior. Repetir guardia antes de cada fase. Ejecutar cada fase manualmente solo después de revisar salidas; sin `--force`, sin continuar tras errores. `inspeccion.sql` no es aserción: confirmar ausencia de **todos** los objetos, también vistas, rutinas, eventos y triggers. Verificar esquema/cotejamiento y permisos. Sin visibilidad completa no se puede probar vacío.
3. Ejecutar `000-registro.sql` una sola vez. Revisar su definición completa y que esté vacío. Un fallo o interrupción aquí puede dejar tabla creada sin registro: detener, conservar evidencia y pedir evaluación humana; no volver a ejecutar. Bootstrap no puede registrar su propio inicio antes de existir. No se considera una migración de dominio aplicada por defecto.
4. En `versiones_esquema`, humano inserta versión `001`, estado `en_progreso`, hash exacto del archivo y hora UTC; confirma el registro antes de DDL. Verifica que no exista previamente esa versión ni ninguna versión `en_progreso`/`fallida` y que no existan las diez tablas ni otros objetos inesperados. Si existe cualquier fila no esperada o parcial, detener. Una PK impide duplicar versiones, pero no impide carreras entre operadores: mantener exclusión operativa externa verificada.
5. Con el mismo destino confirmado y sin reconectar, ejecutar `001-esquema.sql`; el archivo no impone guardia. El operador debe impedir selección o cambio accidental de base, interrupción y conexiones concurrentes. En MySQL 8.4 el DDL atómico se aplica por sentencia compatible, no a varias sentencias como una transacción; el DDL produce commits implícitos y no es reversible con ROLLBACK. Un fallo posterior puede dejar sentencias anteriores aplicadas parcialmente. Ante primer error, desconexión o resultado incierto: detener, no reejecutar ningún archivo ni continuar a roles. No marcar aplicada. Si es seguro y autorizado registrar `fallida`; si no, dejar `en_progreso` y alertar. No borrar ni reparar automáticamente.
6. Reejecutar solo la consulta de inspección, no el DDL. Comparar **individualmente** con la fuente: diez tablas de dominio más registro, columnas, tipos, defaults, null, orden, engines, cotejamientos, índices, PK, FK incluidas acciones y orden compuesto, CHECK y ENFORCED, triggers y objetos inesperados. Se esperan para las diez tablas 10 PK, 10 FK y 19 CHECK; conteos no prueban definiciones. Comprobar hash, estado y evidencia; únicamente tras revisión satisfactoria actualizar `001` de `en_progreso` a `aplicada` con hora UTC, exigiendo una fila afectada. Si hay diferencias o visibilidad insuficiente, detener y tratar como fallo parcial.
7. Para `002`: verificar `001` aplicada con hash correcto, ausencia de versiones pendientes/fallidas y de `002`; verificar tabla roles vacía y que no existan duplicados ni otros roles. Insertar y confirmar `002` `en_progreso` con hash. En transacción InnoDB ejecutar `002-roles.sql` una sola vez, comprobar exactamente los cuatro códigos y ningún otro, y actualizar `002` a `aplicada` en la misma transacción; confirmar solo si toda comprobación es correcta. No usar IGNORE ni UPSERT. Ante error o incertidumbre ejecutar ROLLBACK si sesión sigue viva, detener y registrar `fallida` solo tras inspección; ante pérdida de conexión confirmar el estado antes de cualquier decisión. Nunca reejecutar tras fallo. Una inserción exitosa previa puede haber sido confirmada aunque se pierda respuesta.
8. Humano revoca capacidad temporal del migrador, verifica permisos efectivos y documenta evidencia sin secretos. No conectar aplicación hasta autorización posterior y cierre de pendientes.

**Recuperación:** congelar acceso, conservar registro, hash, definición y evidencia del incidente; comparar información_schema y, si hay datos, coordinar backup y restauración probada con responsable. La remediación, incluso si consiste en una nueva migración correctiva o restauración, requiere diseño y autorización explícitos; no editar a mano `aplicada`, borrar objetos ni reintentar. `fallida`/`en_progreso` no demuestra qué DDL se confirmó. Bootstrap y fallo entre DDL y marca son ventanas especialmente inciertas. El procedimiento no ofrece bloqueo distribuido ni ejecución automática segura.

## Ensayo de privilegios — solo futura base nueva aislada

**Precisiones vigentes:** las instrucciones detalladas de la sección siguiente
prevalecen sobre cualquier indicación histórica en esta sección, especialmente
respecto a los objetos independientes para ALTER y DROP.

Requiere autorización humana separada para provisionar una nueva base exclusivamente llamada `basicmarket_auth_permisos_aislada`, cuentas temporales distintas y permisos equivalentes. Nunca apuntar a la definitiva ni a `basicmarket_autenticacion_test`. El humano comprueba servidor, `DATABASE()`, `CURRENT_USER()`, `@@server_uuid`, `@@port`, `VERSION()`, `SHOW GRANTS`, ausencia de datos ajenos y todos los motores InnoDB antes de cada sesión; compara estado esperado y ensaya previamente esquema y roles bajo el protocolo versionado revisado para ese nombre y fase aislada. Usar la misma guardia parametrizada con fase `prueba_aislada` antes de cada fase y caso, sin modificarla ni cambiar checks. Sin cuentas de prueba ni confirmación explícita, no ejecutar.

Con cuenta de aplicación aislada, comprobar previamente que no existe el fixture ni sus identificadores, roles exactos, estado esperado, privilegios y todos los motores InnoDB; guardia inmediatamente antes de abrir transacción de `pruebas/permitidas.sql`. Detenerse al primer error y hacer ROLBACK; el archivo no lleva guardia autónoma. Contiene INSERT de auditoría dentro de la transacción. Verificar resultados 1 y 0, y consultar con auditor humano que no quedó fixture en ninguna tabla, incluida auditoría; AUTO_INCREMENT puede avanzar aun con rollback. Se incluye SELECT de cada tabla permitida, INSERT de cada tabla permitida y UPDATE de cada columna permitida. Comprobar resultados individuales, no solo ausencia de errores. Los literales binarios y texto son marcadores sintéticos, no credenciales funcionales.

En `pruebas/denegadas.sql` cada sentencia está comentada e independiente: incluye SELECT/INSERT denegados, DELETE por tabla y UPDATE por cada columna no concedida, incluidos `rol_id` y `habilitado`. Humano revisa cada una y ejecuta separadamente tras guardia, estado esperado e identidad aislada, comprobando error del **privilegio objetivo** (por ejemplo 1142/1143), no sintaxis, FK, objeto inexistente, CHECK ni otro privilegio. No ejecutar como lote ni con `--force`. Cada DML en transacción propia con ROLLBACK incluso si hay éxito inesperado; verificar después sin datos persistidos. Para DDL y administración, muestras de riesgo separadas requieren autorización particular, destino inequívoco y revisión humana previa de sintaxis, objeto y condiciones para que un error sea significativo; DDL tiene commits implícitos y ROLLBACK no protege. No ejecutar DROP sobre objeto existente ni DELETE automático; no probar contra bases ajenas. Si alguna operación funciona, detener, preservar evidencia y pedir decisión; nunca limpiar automáticamente. Muestras DDL/administración/globales no prueban ausencia de todos los privilegios: humano debe revisar exhaustivamente SHOW GRANTS, roles activos e indirectos con visibilidad administrativa completa.

### Precisiones de las pruebas de permisos adaptadas

Antes del ensayo, auditor humano con visibilidad completa verifica ausencia de
todos los identificadores y valores del fixture, incluidos HMAC, correos y
auditoría, además de las once tablas InnoDB. Confirma exactamente cuatro roles y
que las versiones `001` y `002` estén aplicadas con sus hashes aprobados; guarda
una línea base de roles y versiones. La cuenta de aplicación no tiene SELECT
sobre auditoría ni versiones. Se requiere exclusión de otros actores y revisión
de `SHOW GRANTS`, roles activos y concesiones indirectas. Sin visibilidad
completa o precondiciones satisfechas, detenerse.

La prueba usa fechas sintéticas: verificación y recuperación de 15 minutos y
sesión de ocho horas. Consumo e invalidación usan registros distintos, sin
reiniciar consumo. En un futuro ensayo autorizado, cada INSERT y UPDATE debe
devolver `ROW_COUNT() = 1` inmediatamente y cada SELECT de valores marcado
`esperado_1` debe dar 1. Ante error o resultado distinto, detener, ejecutar
ROLLBACK si la sesión sigue viva y conservar evidencia. Tras ROLLBACK,
`fixture_esperado_0` debe dar cero. La comprobación adicional del archivo no
demuestra por sí sola que se ejecutó `guardia.sql`; la guardia debe precederla
en la misma sesión, recién abierta y sin transacción previa: autocommit=1 no
demuestra que no exista una transacción explícita. El ejecutor existente no
integra estas pruebas; falta el
envolvente validado que asegure parada ante resultados inesperados.

El INSERT de auditoría comprueba una fila afectada, pero la aplicación carece
de SELECT: **no verifica los valores de esa fila en la transacción**. No
conceder SELECT para eludirlo ni afirmar cobertura completa; falta diseñar y
autorizar una comprobación compatible con aislamiento transaccional. Después
del rollback, auditor humano verifica ausencia del fixture en cada una de las
once tablas: `roles`, `usuarios`, `credenciales`, `verificaciones_email`,
`envios_verificacion`, `sesiones`, `renovaciones_sesion`,
`recuperaciones_contrasena`, `envios_recuperacion`,
`auditoria_autenticacion` y `versiones_esquema`. Compara con la línea base los
cuatro roles y las dos versiones, incluidos estados, hashes y fechas: deben
preservarse, no desaparecer. Evidencia sin secretos ni datos personales.

Todas las negativas permanecen comentadas. Cada caso futuro de DML requiere
una transacción separada con ROLLBACK incluso si tiene éxito; confirmar que el
error sea por el privilegio objetivo. Para ALTER y DROP, se requiere aprobación
específica separada y **dos objetos diferentes**, vacíos y aislados,
aprovisionados previamente por un humano solo para la prueba; verificar
existencia, definición y visibilidad antes de cada caso. Jamás usar tablas del
proyecto. DDL hace commits implícitos; si funciona, detener y no limpiar. La
restricción histórica de no probar DROP sobre objeto existente se sustituye
únicamente para ese objeto aislado, bajo aprobación particular. El esquema
señuelo debe existir por aprovisionamiento independiente autorizado; el catálogo
no lo crea ni lo borra. Antes de probar SELECT allí, confirmar nombre, objeto,
existencia y privilegios; los marcadores comentados no son destinos reales.
GRANT también requiere aprobación separada y puede cambiar permisos si funciona.
No se incluye `SET GLOBAL`. Ninguna muestra sustituye la revisión administrativa
exhaustiva de `SHOW GRANTS`, roles activos y concesiones indirectas.

## No garantizado y decisiones pendientes

- Se requiere confirmar retención y eliminación autorizada, controles contra abuso y límites, consistencia y protección de auditoría, custodia/rotación HMAC, recuperación ante incidentes y restauración. No inferir políticas de estas tablas.
- Restricciones SQL no garantizan autenticación, roles, validación de servidor, expiración real, uso único concurrente, bcrypt, JWT, seguridad de correo ni resistencia a abuso. Aún faltan diseño y pruebas de backend, fallos externos y concurrencia.
- Resultados aquí: solo revisión estática; no se ejecutó SQL, no se verificaron permisos reales ni se probó el runbook. Incluso la validación de la fuente en otro entorno fue comunicada por el usuario, no verificada por este agente. Se necesitan pruebas humanas con credenciales de prueba y aprobación específica; no abrir ni ejecutar ahora.
# Preparación fase B: avance parcial, no autoriza ejecución

La comparación simulada acepta la ausencia de registro de 000: es una
inicialización especial y no se fabrica historia. Si existe registro 000,
se exige conservadoramente estado `aplicada` y checksum aprobado; cualquier
otro estado se rechaza. El checksum suministrado y el inventario simulado no
demuestran por sí solos el checksum real ni la estructura efectiva de 000.

Bloqueos: faltan acreditar independientemente procedencia y visibilidad,
la comparación completa con SHOW CREATE y validar la guardia 004 comentada.
El recolector preparado no verifica el checksum del archivo 000 ni valida su
definición frente a un patrón aprobado. No se ha validado MySQL ni se garantiza consistencia de metadatos;
el validador actual acepta datos suministrados y no es evidencia independiente.
No habilitar el ejecutor ni aplicar 004 sobre la base de esta preparación.

Pruebas locales: `python -m unittest discover -s preparacion-autenticacion/pruebas -p "test_*.py"`:
32 pruebas correctas, incluidas pruebas estáticas y de cursor simulado;
`npm test -- --runInBand`: 22 suites y 214 pruebas correctas.
No se ejecutó SQL ni se conectó MySQL.
# Preparación parcial de comparación (no autoriza migración)

`comparacion_preparada.py` ofrece comparación literal diagnóstica y verificación
SHA-256 de cinco rutas fijas contra expectativas externas; no se conecta ni
ejecuta SQL. No genera ni aprueba hashes. El manifiesto candidato completo y la
conversión del inventario real a ese manifiesto aún están pendientes: no usar
esta preparación como verificación suficiente ni como autorización. La igualdad
literal de una evidencia no acredita su completitud; el recolector entrega
`visibilidad_acreditada=False` y el resultado siempre indica `autoriza=False`.
Information_schema y SHOW CREATE dependen de privilegios y no garantizan una
instantánea consistente frente a DDL concurrente. Se requiere revisión humana,
control externo de visibilidad y concurrencia, y autorización separada antes de
cualquier ejecución. Cualquier modificación de guardia, manifiesto o 000/001/002
invalida la aprobación anterior: revisar de nuevo y aprobar externamente cada
nuevo SHA-256. No leer archivos privados ni confiar en hashes autogenerados.
