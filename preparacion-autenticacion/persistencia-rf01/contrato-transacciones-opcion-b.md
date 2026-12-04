# Opción B: transacciones en Node.js — propuesta, no validada

Opción B priorizada por el usuario: una conexión física exclusiva por transacción;
rutinas del flujo sin START TRANSACTION, COMMIT, ROLLBACK, DDL, SET autocommit,
ni llamadas indirectas que confirmen o liberen bloqueos. La conexión no se comparte
entre peticiones ni promesas concurrentes; solo Node es dueño del límite transaccional.
Esto evita el START interno que preocupa en 003, pero no demuestra por sí mismo
atomicidad ni constituye autorización para implementar rutinas o ejecutar SQL.

## Ciclo propuesto y verificación pendiente

1. Obtener conexión exclusiva de proveedor confiable. Asegurar sesión limpia y
   estado conocido mediante mecanismo compatible con mysql2 y MySQL validado; no
   inferirlo por `autocommit=1`, ni comenzar sobre una conexión de estado incierto.
   Sin garantía de limpieza, destruir y detener. Configurar UTC y aislamiento
   explícito antes de empezar. El pool actual solo expone `ready/close`: no es aún
   un proveedor de transacciones. No acceder a `.env` durante esta preparación.
2. Ejecutar `beginTransaction` una sola vez, entregar objeto transaccional privado
   a operaciones que no obtienen conexiones ni controlan transacción. Validar cada
   resultado y límites; cualquier error lógico fuerza rollback, excepto detección de
   reutilización cuyo objetivo es confirmar revocación sin emitir credenciales.
3. Confirmar una vez y solo responder éxito después de COMMIT confirmado. Fallo
   antes de enviar COMMIT: solicitar ROLLBACK; liberar al pool únicamente si rollback
   y estado de sesión son inequívocos; ante fallo de rollback, timeout, cancelación o
   limpieza incierta, destruir. No compartir ni reutilizar conexiones tardías.
4. Error, timeout o pérdida de conexión durante/después de COMMIT: resultado
   **desconocido**, incluso si un rollback posterior parece correcto. Destruir,
   no liberar, no emitir credenciales, no reintentar operación financiera o sesión
   ciegamente; respuesta genérica sin afirmar rollback. Registro seguro sin secretos
   e intervención/reconciliación aún por diseñar. En revocación incierta no afirmar
   logout; fallar cerrado y resolver estado antes de conceder nuevas autorizaciones.
5. Tras COMMIT confirmado, liberar solo si la sesión es segura; si falla liberación,
   no reclasificar retroactivamente el COMMIT como rollback. Si respuesta se pierde
   tras commit confirmado, estado persistido existe: no repetir ciegamente.

Verificar con mocks todos los caminos, incluida resolución tardía, fallos de begin,
rollback, commit y release. Solo prueba aislada autorizada demuestra semántica real
de mysql2, limpieza, bloqueos, timeouts e incertidumbre. El `withTransaction` actual
de `sessions.js` intenta rollback y puede liberar tras fallo de commit: **no cumple**
este contrato; consumo y emisión se hacen en transacciones separadas. No se conecta
este flujo al login. Pruebas existentes en verde no subsanan estas brechas.

## Intentos y concurrencia

Ventana móvil de fallos `(ahora - 15 min, ahora]` medida desde `confirmada_en`,
no desde reserva. Reservas pendientes con `vence_en > ahora` ocupan capacidad;
tras exactamente 30 s dejan de contar. Confirmación tardía denegada, sin login ni
fallo retroactivo; registro seguro separado si falla la infraestructura. Dos filas
por solicitud se insertan/finalizan juntas, bajo cerrojos de correo e IP de TODAS
las versiones HMAC activas en orden global idéntico. Éxitos no borran fallos.
Rotación escalonada coordinada: conservar claves previas hasta el último fallo
confirmado más 15 min y vencimiento de reservas, sin doble conteo. Falta una versión
o reloj confiable: negar. La purga respeta 24 h desde fin de vigencia, incluido
`confirmada_en + 15 min` para fallos; no borrar coordinación mientras se use.

## Cambios simultáneos

No retener transacción abierta durante bcrypt: leer hash y versión/identidad de
credencial, verificar fuera, y antes de crear sesión bloquear usuario y credencial,
releer hash y estado/rol; si cambió el hash o identidad, invalidar verificación y
cancelar sin iniciar sesión. Validar fecha de correo no futura, cuenta y rol bajo
bloqueo; coordinar todas las escrituras de contraseña y rol con el mismo orden de
bloqueo. Para renovar, bloquear usuario, sesión y renovación en orden global
documentado, releer estado/rol/expiración y hacer consumo, nueva renovación y
auditoría en una sola transacción. Revocar y autorizar deben observar el mismo
orden de bloqueos; una petición que ya fue autorizada antes del commit de revocación
no puede deshacerse retroactivamente. Decidir tratamiento de sesiones existentes
tras cambio de contraseña antes de habilitar. No asumir garantías de otros módulos
que aún no implementan este protocolo; probar carreras reales.

## Bloqueo: frontera de privilegios y operaciones parciales

Una app con EXECUTE de rutinas parciales puede llamarlas individualmente con
autocommit, hacer COMMIT entre pasos o saltarse bcrypt. MySQL no autoriza por
estado de transacción mediante un GRANT; sin barrera verificable de transacción,
no se puede afirmar atomicidad frente a credencial de aplicación comprometida.
Dar UPDATE directo tampoco impide borrar marcas de revocación/consumo. Triggers
pueden proteger transiciones irreversibles, pero no prueban verificación bcrypt,
ni obligan a completar todas las operaciones. Tests con mocks no prueban privilegios.

Alternativas inicialmente consideradas: (A) aceptar explícitamente como
frontera de confianza el proceso/credencial Node y sus llamadas aisladas, con
rutinas monotónicas y pruebas, sabiendo que un cliente SQL comprometido puede
producir estados parciales; (B) investigar una operación SQL indivisible que
encapsule el cambio completo y verificación apropiada sin COMMIT interno, y
demostrar que su uso independiente no permite saltos o éxito no autorizado;
o (C) revisar otra frontera arquitectónica y pedir aprobación previa. Ninguna
garantiza identidad contra una app comprometida por sí sola.

El usuario aceptó explícitamente el proceso Node/Auth y su credencial SQL de
mínimo privilegio como frontera de confianza, con el riesgo residual de operaciones
parciales si se compromete. No se han creado privilegios ni existe aún garantía DB.
Se añadió `autenticacion/repositories/transaction-manager.js`, aislado y sin
conexión real: requiere un proveedor que garantice exclusividad, limpieza, UTC y
aislamiento acordado. La bandera del proveedor es una declaración, no una prueba.
El proveedor también debe garantizar que destruir invalide definitivamente el
préstamo, incluso si una liberación asíncrona o adquisición termina tarde; no
existe todavía proveedor real que demuestre ese contrato.
Los tests de mocks no validan esas propiedades ni el comportamiento de MySQL.
No se ha integrado en el repositorio antiguo ni habilitado login. La revalidación
bajo lock y emisión/rotación atómica siguen pendientes; los adaptadores anteriores
no satisfacen este contrato y no deben
usarse en producción. Aún faltan diseño y validación de triggers para impedir
transiciones irreversibles, sin afirmar que existan o se hayan ejecutado.

## Prototipo aislado de intentos

`autenticacion/repositories/attempts-transactional.js` contiene consultas
parametrizadas sobre el DDL de 004, sin conexión ni integración de aplicación.
El consumidor aporta una transacción exclusiva, identificador de 16 bytes,
reloj fiable, canonizador de IP confiable, lista completa requerida de versiones
y claves HMAC inyectadas. La integridad de la lista, distribución de claves,
canonización equivalente entre instancias y sincronización de relojes dependen de
infraestructura externa que aún no existe. No se lee configuración ni se generan
secretos. El control cuenta cada solicitud una vez por ámbito entre versiones.

La reserva y la confirmación son operaciones separadas, cada una dentro de una
transacción propia; cualquier excepción debe propagarse fuera del callback para
que el gestor revierta ambas filas. Nunca capturar un error y hacer commit. El
resultado solo es utilizable después de commit confirmado; un commit incierto no
permite emitir acceso ni reintentar a ciegas. La versión de escritura debe
permanecer estable hasta que las reservas en vuelo finalicen o caduquen. La
confirmación rechaza expiración observada antes de retornar, pero la futura
emisión de sesión debe comprobar caducidad de nuevo y resolver la posibilidad de
que caduque durante commit: este prototipo no implementa login ni lo garantiza.
No implementar purga con borrado de coordinación mientras se utiliza.

## Prototipo parcial para sesión inicial

`autenticacion/repositories/verified-session-transactional.js` prepara la
confirmación de intento, relectura bloqueada de usuario y credencial, comparación
de hash y fecha de cambio, creación de sesión y renovación y auditoría en el
`tx` recibido. Requiere el puerto de intentos y no controla commit. El consumidor
confiable es responsable de ejecutar bcrypt antes y fuera de esta transacción,
conservar el snapshot exacto y la expiración de la reserva cuyo commit fue confirmado, y
propagar errores. El componente no comprueba bcrypt por sí mismo, no proporciona
un flujo de login ni emite credenciales; nunca debe tratarse `{prepared: true}`
como autorización. Una excepción debe revertir también la confirmación de intento.
Solo tras commit confirmado se podría continuar, y todavía debe resolverse la
caducidad durante commit antes de permitir cualquier acceso.

La rotación completa, revocación por reutilización, tratamiento del fallo de
bcrypt y generación/entrega segura de credenciales permanecen pendientes. No
hay proveedor de transacciones real ni integración de los repositorios anteriores;
los mocks no prueban locks, atomicidad, permisos, ni coordinación entre módulos.

Las consultas de bloqueo/lectura actual, aislamiento, privilegios mínimos,
tiempos, deadlocks y atomicidad no están ensayados en MySQL; las pruebas con
dobles solo verifican el contrato simulado. 004 continúa comentado y no ejecutado.
