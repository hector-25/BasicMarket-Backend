# Ensayo RF-01 — ejecución parcial comunicada

El usuario comunicó una ejecución manual parcial; véase `04-registro-resultados.md` para sus límites y resultados. Este paquete no autoriza nuevas conexiones, creación de objetos ni cambios de configuración. RF-01 contempla registro, verificación de correo e inicio/cierre de sesión; el ensayo estudia únicamente el bloqueo previo a START del diseño de registro, no implementa autenticación ni demuestra seguridad de producción.

El esquema `basicmarket_ensayo_transacciones_rf01` fue propuesto como nuevo, distinto de la base test existente y de cualquier base definitiva o de permisos; el usuario comunica que permanece. Un esquema no es una instancia: separar por nombre no aísla instrumentación global, usuarios, recursos ni XA. PT08 y PT13 requieren exclusivamente una **instancia desechable aislada**, aprobada expresamente; no se autoriza crearla aquí. Antes de cualquier ensayo futuro se requiere aprobación humana explícita del destino, alcance, cuentas, pasos y tratamiento de resultados; confirmar identidad de instancia, estado del esquema, destino no productivo, sin datos reales, sin replicación ni conexiones ajenas y con plan de parada. Si falla una precondición, detenerse sin corrección automática.

`01` propone un único fixture InnoDB sintético; `02` enumera observaciones comentadas; `03` contiene PT01–PT13 y `04` el registro parcial. El paquete no contiene procedimientos reales, credenciales, GRANT ni limpieza automática. No descomentar ni ejecutar los archivos. Nuevas operaciones requieren aprobación posterior; el esquema del ensayo no es contrato ni migración RF-01.

Conexiones físicas A y B independientes, sin pool ni reconexión automática; registrar identificadores para detectar reconexión. A genera el estado, B observa externamente. Una tercera cuenta administrativa separada puede inspeccionar privilegios y configuración, sin intervenir durante la medición. Opciones futuras: dos clientes interactivos o dos conexiones del mismo cliente con autocommit y aislamiento explícitos; autenticar por un mecanismo seguro aprobado, sin secretos en argumentos, archivos de este paquete, capturas ni logs. TLS y validación de identidad cuando corresponda. No confiar en historial ni credenciales guardadas automáticamente.

Registrar por separado identidad y roles efectivos de A, B y auditor, privilegios globales y de esquema/tabla, y resultados de acceso. Para diagnóstico, considerar SELECT limitado a las tablas concretas de Performance Schema, incluida `threads`; no conceder acceso amplio por defecto. THREADS tiene reglas propias de visibilidad: verificar que B ve inequívocamente el hilo de A y sus flags; falta de acceso o visibilidad implica **indeterminado**, no ausencia de transacción. `XA RECOVER` requiere `XA_RECOVER_ADMIN`; no concederlo a la aplicación. No ejecutar SHOW GRANTS de otras cuentas sin autorización y privilegios pertinentes.

Comparar datos desde B con READ COMMITTED o una transacción nueva por lectura, finalizando cada lectura antes de la siguiente; nunca usar un snapshot REPEATABLE READ antiguo. Mantener A sin actividad entre hitos, capturar tiempos y orden; la observación desde A puede iniciar/alterar un evento, especialmente con autocommit desactivado. Contrastar muestreo externo con observación en A y, solo si se aprueba otra etapa con rutina experimental aislada, el efecto de CALL: aquí no se crea ni llama procedimiento alguno. Cada consulta de diagnóstico tiene coste y puede cambiar qué evento es corriente. Una fila ausente, evento terminado o autocommit=1 no demuestra ausencia de transacción; instrumentación, consumidores, filtrado, permisos, retención, concurrencia y límites de observación importan.

Capturas mínimas anonimizadas, sin secretos ni datos personales, con hora, zona, versión, orden de eventos y duración; definir responsable, almacenamiento protegido, acceso y plazo de retención **antes** de la ejecución. Sin plazo aprobado no capturar. No inferir que P_S es un guard fiable: registrar falsos negativos, falsos positivos e inconclusos; el bloqueo RF-01 permanece hasta decisión y validación independiente.

## Fuentes oficiales MySQL 8.4

- [Transaction tables y límites](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-transaction-tables.html)
- [events_transactions_current](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-events-transactions-current-table.html)
- [threads](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-threads-table.html)
- [setup_consumers](https://dev.mysql.com/doc/refman/8.4/en/performance-schema-setup-consumers-table.html)
- [Commit implícito](https://dev.mysql.com/doc/refman/8.4/en/implicit-commit.html)
- [XA y recuperación](https://dev.mysql.com/doc/refman/8.4/en/xa-statements.html)
