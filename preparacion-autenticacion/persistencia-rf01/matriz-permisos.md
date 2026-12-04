# Permisos RF-01 — propuesta, NO EJECUTAR

Node/Auth es la frontera de confianza aceptada y propietario de cada transacción;
los repositorios emplean DML parametrizado directo. La rotación transaccional es
un prototipo aislado con pruebas simuladas, no login operativo. 004 contiene DDL,
triggers y dos procedimientos candidatos íntegramente comentados, sin validación
en MySQL. No hay concesiones aprobadas ni aplicadas; 003 sigue bloqueada.

| Identidad candidata | Acceso propuesto, pendiente de validación |
|---|---|
| Aplicación | DML por tabla y columna según 004, sin DELETE, DDL ni EXECUTE de mantenimiento. Alcance de bloqueos pendiente. |
| Mantenimiento | Exclusivamente EXECUTE sobre `candidatos_purga` y `purgar_intento`, sin acceso directo a tablas. |
| Definer de purga | Cuenta separada bloqueada sin login ni PROXY: SELECT/DELETE en intentos, SELECT y posible UPDATE mínimo en coordinación para bloqueo, INSERT por columnas en auditoría; sin DELETE en coordinación. Requiere comprobar grants efectivos y privilegios de ejecución de rutinas. |
| Auditor | SELECT acotado sujeto a aprobación y minimización; sin credenciales ni hashes. |
| Migrador | DDL temporal estrictamente necesario, no habilitado. |

Sin privilegios globales, GRANT OPTION ni roles heredados. Los nombres y grants
de 004 son simbólicos, no se crean cuentas ni se aprueban permisos con ellos.

## Lecturas con bloqueo

Según [MySQL 8.4, Locking Reads](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html),
`FOR UPDATE` requiere SELECT y al menos uno de DELETE, UPDATE o LOCK TABLES;
`FOR SHARE` requiere SELECT. Los bloqueos requieren transacción y se liberan al
confirmar o revertir. En `verified-session-transactional.js` se bloquean usuario,
rol y credencial; en `rotation-transactional.js`, usuario, rol, sesión y
renovación; `sessions.js` bloquea sesión y renovación; `attempts-transactional.js`
bloquea coordinación e intentos. Examinar cada tabla del JOIN y grants efectivos
en MySQL 8.4: no se ha validado el alcance por columna.

UPDATE sobre identificadores de roles, usuarios o credenciales ampliaría capacidad
de modificación y **no está aprobado**. FOR SHARE podría evitar ese UPDATE para
lecturas inmutables, pero hay que evaluar cambios concurrentes, orden de bloqueo,
conversión a bloqueo exclusivo y deadlocks; no sustituirlo automáticamente donde
se modifica la misma fila. LOCK TABLES o DELETE amplían privilegios y tampoco se
aprueban como alternativa. Queda pendiente decisión y ensayo de mínimo privilegio
por tabla y columna, incluidas las lecturas del definer. No desplegar mientras no
se resuelva. Los triggers candidatos no eliminan el riesgo de DML comprometido.

La comprobación postcommit candidata usa `FOR SHARE` para leer sesión y renovación
sin modificarlas en esa transacción; mantiene los bloqueos hasta el commit de lectura
y no requiere convertirlos a exclusivos. Protege frente a cambios concurrentes de
esas filas durante la lectura, no después del commit ni durante la entrega. El login,
la rotación y la reconciliación conservan sus bloqueos anteriores cuando van a
escribir: no se sustituye `FOR UPDATE` de forma automática. Debe comprobarse en
MySQL real el JOIN, plan, orden, privilegios y deadlocks; no se concede UPDATE sobre
identificadores para satisfacer bloqueos ni se aprueba ningún grant por este texto.

## Purga y auditoría

`candidatos_purga` devuelve solo IDs, como máximo 100 por llamada, agrupando los
dos ámbitos elegibles después de 24 horas desde el fin de vigencia; el resultado
es orientativo, no reserva filas. `purgar_intento` revalida ambos bajo bloqueos,
borra exactamente dos y escribe auditoría en la misma transacción. Nunca borrar
coordinación: crece sin límite y exige monitoreo de capacidad; su marca no acredita
actividad. Reintentar deadlocks de modo acotado solo tras rollback completo; ante
commit incierto fallar cerrado. El caller Node debe usar transacción explícita y
rollback completo ante cualquier error, incluso fallo de auditoría; autocommit o
confirmar tras error no son seguros. Las rutinas no controlan la transacción.

El registro existente `auditoria_autenticacion` usa actor y sujeto NULL, acción,
resultado, motivo con identidad técnica declarada y cantidad 2, correlación igual
al ID de solicitud y hora UTC. La identidad declarada es evidencia externa, no
prueba de autenticidad: el caller debe autenticar y vincular responsable y ejecución
externamente. No introducir correo, IP ni HMAC en auditoría o logs. La protección
ante un caller malicioso no está garantizada. Faltan ensayos autorizados de sintaxis,
grants, relojes, concurrencia, errores, auditoría, rollback y recuperación; no se
promete que la reserva permanezca vigente hasta el commit.
