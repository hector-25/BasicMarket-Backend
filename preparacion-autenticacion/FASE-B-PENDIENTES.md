# Fase B: avance parcial, sin autorización de ejecución

El recolector aislado usa listas explícitas de propiedades de `information_schema`,
sin estadísticas dinámicas como `CARDINALITY` ni contadores de tabla. Solo recibe
un cursor inyectado; no crea conexiones. La evidencia continúa sin acreditar
visibilidad completa ni instantánea consistente y no autoriza migraciones.

Existe `manifiesto-estructurado-rf01.json`, candidato derivado de las fuentes
000/001/002 fijadas por hash, con cláusulas literales, columnas, índices ordenados,
CHECK, foráneas, motor y roles. `generar_manifiesto_estructurado.py` es específico
de esas fuentes, no un analizador SQL general; rechaza cualquier cambio de bytes.
Conserva el manifiesto fuente. El cotejamiento de tabla y los atributos de texto
no declarados se dejan como heredados/no declarados; no se infieren defaults ni
representaciones del motor. No está aprobado ni acredita el estado de MySQL.

`comparar_estructurado` exige seis SHA-256 externos explícitamente aprobados,
incluido el manifiesto estructurado; vincula los hashes de sus fuentes y analiza
los mismos bytes leídos y hasheados, sin reabrir el manifiesto después de la
verificación. Rechaza hashes, identidad y metadatos requeridos incompletos. Compara
solo nombres/tipo de tabla/motor, nombres/orden/nulabilidad de columnas y
nombres/unicidad/orden/columnas de índices. Una diferencia se informa como falsa;
el resultado global es siempre `rechazado`, `autoriza: false`, aun con coincidencia
parcial. Las aprobaciones de hash deben proceder de revisión independiente: el
código no las genera ni acredita la procedencia de la evidencia.

No verifica tipos, defaults, auto_increment, charset/cotejamiento, propiedades
adicionales de índices, CHECK, FK, restricciones, roles o versiones, definiciones
u objetos adicionales. No se infiere ninguna equivalencia de CHECK. La forma del
recolector se comprueba, pero no prueba visibilidad ni instantánea consistente.
`verificar_archivos` es una API histórica de diagnóstico que devuelve solo un
booleano: jamás debe usarse como permiso para reabrir archivos o ejecutar SQL.

La lectura de bytes usados elimina la relectura del manifiesto en esta comparación,
pero no acredita una instantánea atómica de los seis archivos ni impide sustitución
de rutas durante la lectura, mutación posterior, DDL concurrente o falsificación de
evidencia. No es una barrera de seguridad para ejecución. Es imprescindible resolver
TOCTOU extremo a extremo y revisar procedencia, ACL y concurrencia antes de cualquier
operación futura. `main` sigue bloqueado; `FILES` no incluye 003 ni 004. Guardia,
ejecutor y migraciones no se alteraron.

Se requiere revisión humana y pruebas autorizadas en MySQL real para confirmar
propiedades disponibles, representación de CHECK, valores predeterminados,
privilegios y estabilidad frente a DDL concurrente. Las pruebas con cursor falso
no validan la sintaxis ni el comportamiento del motor. No se ejecutó SQL real.

## Barreras obligatorias antes de autorizar la ejecución

- Completar y revisar la comparación de tipos, defaults, auto_increment,
  nulabilidad, charset/cotejamiento, CHECK, FK, índices, roles, versiones,
  restricciones y objetos adicionales; no asumir equivalencia de expresiones.
- Acreditar independientemente procedencia, visibilidad completa y consistencia
  de la evidencia de metadatos; varias consultas no constituyen por sí solas una
  instantánea coherente, especialmente ante DDL concurrente.
- Resolver TOCTOU de extremo a extremo: identidad y bytes aprobados, ACL,
  sustitución de rutas y mutación entre verificación y uso. La lectura y el hash
  del manifiesto no protegen por sí solos todos los archivos ni su ejecución.
- Diseñar y validar una barrera que vincule guardia, comprobación de esquema y
  DDL, incluida la coordinación contra DDL concurrente; no presumir que una
  transacción MySQL vuelve atómico el DDL. Mantener el ejecutor cerrado hasta
  demostrarla con pruebas reales autorizadas y revisión independiente.
- Exigir aprobación humana independiente de los hashes exactos de los archivos
  y del procedimiento de uso; regenerar o verificar un hash no es aprobarlo.
  Cualquier cambio de bytes requiere nueva revisión y aprobación.
- 003 permanece bloqueada, 004 comentada y fuera de `FILES`, y `main` deshabilitado.
  Ninguna coincidencia parcial, prueba simulada ni cierre condicionado de esta
  fase autoriza migraciones o el login real.

## Pendientes de persistencia y privilegios RF-01

El prototipo de intentos consulta `UTC_TIMESTAMP(6)` mediante la transacción tras
los locks de coordinación y, en confirmación, tras los locks de intentos; vuelve
a consultar al terminar sus escrituras. La confirmación usa `UTC_TIMESTAMP(6)`
en la propia sentencia, como requiere el trigger candidato 004. Las fechas se
reciben como `Date`, con precisión de milisegundos y bajo el supuesto aún no
verificado de configuración UTC del driver y de la sesión. El reloj y la
configuración del servidor también requieren validación. Los prototipos de sesión
verificada y rotación leen la hora MySQL tras sus locks y al terminar escrituras;
el login sigue usando reloj Node y rotación conserva además el reloj Node para
comprobar después del commit. Ese reloj adicional no demuestra vigencia si los
relojes divergen. Falta adaptar el flujo completo y comprobar expiración justo
antes del commit sin presumir que permanece vigente durante el commit. Los mocks
no demuestran sintaxis, privilegios, timezone ni semántica del motor. No se promete
que la reserva o sesión siga vigente durante COMMIT; ante expiración posterior o
resultado incierto no emitir tokens ni cookies ni reintentar ciegamente. Hace
falta reconciliación revisada o un prototipo cerrado por defecto.

Evaluar en MySQL autorizado los privilegios mínimos efectivos para cada
`SELECT ... FOR UPDATE` y sus JOIN, según versión y documentación del motor,
sin conceder por defecto `UPDATE` sobre identificadores. Documentar las brechas
cuando el mínimo necesario permita modificar columnas no deseadas: Node es una
frontera de confianza, no una garantía de integridad frente a credenciales abusadas.
No otorgar ni probar privilegios reales sin autorización expresa.

## Composición aislada y reconciliación pendiente

`isolated-auth-composition.js` ensambla proveedor físico inyectado, gestor,
intentos, sesión verificada, bcrypt, login y rotación, pero devuelve únicamente
la barrera incondicionalmente cerrada. No se importa desde la app real y no
ofrece un interruptor para activarla. Su construcción no abre conexiones. La
afirmación `cleanExclusiveUtc` depende del driver inyectado: no demuestra que
la conexión sea física, exclusiva o UTC. El ensamblaje y los fakes no constituyen
un proveedor real seguro ni permiten emitir tokens o cookies.

Ante `COMMIT_UNKNOWN` el gestor destruye el lease y propaga el error, sin rollback
supuesto ni reejecución automática; el resultado de la operación es desconocido.
La política actual del prototipo cerrado es **no emitir**, no recuperar secretos
ni repetir el intento de forma ciega. Una futura reconciliación requiere diseño y
aprobación específicos: correlación durable sin guardar secretos, consulta
autorizada en conexión nueva y confiable, distinción entre confirmado/no
confirmado/indeterminado y tratamiento de sesiones o renovaciones huérfanas,
incluidas sus revocaciones auditadas. No existe aún implementación ni garantía de
que una lectura aislada resuelva un commit todavía en curso; ante indeterminación
se mantiene cerrado. Los resultados sensibles nunca se registran en logs.

No hay garantía de tiempo fiable: login y la comprobación tras commit de rotación
siguen usando Node y pueden discrepar de MySQL; las consultas UTC transaccionales
no aseguran vigencia durante ni después del commit. Sin una estrategia revisada
de reloj, sincronización, precisión, postcommit y reconciliación, no emitir
credenciales ni activar la composición real. Una comprobación anterior al commit
no prueba por sí misma su vigencia posterior.

Para reducir privilegios, evaluar si lecturas que solo necesitan impedir cambios
pueden usar `FOR SHARE` en lugar de `FOR UPDATE`. No sustituirlas mecánicamente:
el upgrade posterior a escritura, las carreras, el orden de locks y los deadlocks
pueden cambiar, y las filas que se modifican siguen requiriendo privilegios DML.
Comprobar en la versión MySQL autorizada y por tabla/JOIN los privilegios mínimos
de cada lectura bloqueante y escritura, incluida la posibilidad de privilegios más
amplios que SELECT para `FOR UPDATE`; comparar con `FOR SHARE` y documentar las
brechas. Ninguna de estas alternativas se ha validado ni concedido en MySQL real.
