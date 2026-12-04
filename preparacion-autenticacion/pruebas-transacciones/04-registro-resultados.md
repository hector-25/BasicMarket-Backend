# Registro de resultados comunicados — ensayo RF-01

El usuario comunicó y confirmó verbalmente los resultados siguientes. No se dispone aquí de salidas de consola ni capturas; no se han verificado independientemente ni deben reconstruirse detalles no comunicados. No incorporar contraseñas, tokens, datos personales ni credenciales.

- Entorno comunicado: MySQL 8.4.13, puerto 3307; preparación correcta. Versión del cliente, responsable, fecha y evidencia de aislamiento: no comunicados.
- La base `basicmarket_ensayo_transacciones_rf01` permanece; no se informa confirmación de ausencia previa ni se autoriza su eliminación.
- Identidades A, B y auditor mediante alias; roles y privilegios efectivos separados y alcance SELECT P_S / visibilidad THREADS: pendiente.
- IDs de conexión e hilo, flags de instrumentación y consumidores, aislamiento y autocommit: pendiente.
- Aprobación adicional PT08 y valores globales iniciales/finales: pendiente.
- Aprobación adicional PT13, XID ficticio, responsable de XA_RECOVER_ADMIN y plan manual: pendiente.
- Hora UTC, duración máxima, política de retención, ubicación protegida y responsable: pendiente.

| Caso | Estado | Hitos A y tiempo | B: snapshots frescos y P_S | Esperado / observado | Permisos y errores | Riesgo / decisión |
|---|---|---|---|---|---|---|
| PT01 | Satisfactorio según usuario | No comunicado | No comunicado | Sin salida de consola disponible | No comunicado | Sin verificación independiente |
| PT02 | Satisfactorio según usuario | No comunicado | No comunicado | Sin salida de consola disponible | No comunicado | Sin verificación independiente |
| PT03 | Satisfactorio según usuario | No comunicado | No comunicado | Sin salida de consola disponible | No comunicado | Sin verificación independiente |
| PT04 | No ejecutado | | | | | |
| PT05 | No ejecutado | | | | | |
| PT06 | No ejecutado | | | | | |
| PT07 | No ejecutado | | | | | |
| PT08 — información ausente o incompleta | No ejecutado | | | | | |
| PT09 — permisos insuficientes | No ejecutado | | | | | |
| PT10 — efecto consulta y CALL | Diagnóstico parcial según usuario; CALL pendiente | No comunicado | No comunicado | Sin procedimiento ni salida de consola disponible | No comunicado | No concluyente para CALL |
| PT11 — desconexión | No ejecutado | | | | | |
| PT12 — START y commit implícito | Satisfactorio según usuario | No comunicado | No comunicado | Confirma commit implícito; marcador 1: 0, marcador 2: 1 | No comunicado | Sin salida de consola ni verificación independiente |
| PT13 — XA | No ejecutado | | | | | |

Registrar también falso positivo, falso negativo, ausencia de visibilidad, reconexión, efecto de observación, eventos sustituidos y cualquier resultado inconcluso. La ausencia de fila no es éxito. No hay conclusión de seguridad ni desbloqueo RF-01 sin revisión independiente y decisión humana posterior.

## Plan técnico propuesto, sin implementación

- Mantener la decisión previa: el procedimiento es dueño de su transacción y debe proteger la atomicidad incluso frente a un invocador que intente confirmar después de un fallo. Un rollback propio ante errores y propagación del error son necesarios, pero no resuelven por sí solos una transacción previa del invocador: START puede confirmarla implícitamente. No basar la guardia en la ausencia de eventos de Performance Schema ni en autocommit.
- El bloqueo continúa: no se ha demostrado una precondición fiable dentro del procedimiento para rechazar una transacción previa antes de cualquier efecto. Una conexión dedicada y limpia, sin transacción externa ni reutilización insegura, reduce riesgos operativos, pero no garantiza la propiedad ante un invocador hostil con acceso directo a la rutina. Antes de implementar, solicitar decisión explícita: mantener la amenaza y aprobar un mecanismo de rechazo demostrable y validado, o cambiar expresamente el modelo de amenaza/contrato para confiar únicamente en un invocador controlado. No presentar esta segunda opción como equivalente.
- Si se aprueba y valida una solución compatible, mantener corta la transacción: validar entradas y calcular bcrypt fuera de ella; dentro, efectuar solo las operaciones atómicas de registro, restricciones de unicidad y auditoría previstas en el diseño aprobado; confirmar o revertir antes de comunicaciones externas. La verificación de correo y su envío se coordinan sin mantener bloqueos durante llamadas de red; falta definir el manejo fiable de fallos sin inventar contrato.

## Etapas futuras RF-01 — sujetas a autorización

1. Cerrar el contrato de API y el bloqueo anterior; revisar el diseño de datos y permisos sin introducir endpoints ni tablas no aprobados.
2. Preparar Gateway y servicio Node.js/Express: validación de entradas, bcrypt, JWT, roles y acceso a MySQL exclusivamente desde el servicio; configuración por entorno y HTTPS en despliegue. Registro público limitado a cliente según decisión previa; correo mediante adaptador, sin secretos en logs.
3. Separar identidades: aplicación con mínimo privilegio de ejecución de rutina aprobada, sin escritura directa sobre usuarios ni privilegios administrativos; DEFINER con permisos estrictamente necesarios y cuenta administrativa separada. Revisar permisos efectivos, acceso a datos de autenticación y revocación antes de habilitar cualquier identidad.
4. Tras aprobación humana de entorno y ejecución, añadir Jest/Supertest para registro, verificación e inicio/cierre de sesión: válidos, entradas inválidas, duplicados concurrentes, roles y permisos insuficientes, rollback y fallo de correo simulado. Validar integración MySQL aislada y amenaza del invocador, incluyendo transacción previa y confirmación tras error; no usar servicios externos reales. Integrar por etapas solo después de superar revisión y pruebas.
