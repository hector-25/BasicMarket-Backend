# Repositorios de autenticación

Acceso a persistencia de autenticación, siempre con conexión inyectada y consultas parametrizadas. Ningún repositorio abre conexiones por sí mismo ni lee `.env`.

- `users.js`: consulta de usuario por correo normalizado (`usuarios` + `roles` + `credenciales`).
- `sessions.js`: sesiones y renovaciones (`sesiones`, `renovaciones_sesion`). Transacción explícita, consumo atómico de renovaciones y detección de reutilización con revocación.
- `database.js`: pool diferido para readiness.
- `rotation-transactional.js`: prototipo aislado de rotación con locks de usuario,
  sesión y renovación, consumo e inserción en una transacción; reutilización
  confirma revocación de sesión y familia. No está conectado al gestor anterior
  ni al login; sus consultas y orden de bloqueo no han sido ensayados en MySQL.
  Un commit incierto falla cerrado; si caduca después de un commit confirmado,
  no se entrega el sucesor aunque su hash pueda permanecer en la base.

El gestor anterior `session-manager.js` sigue utilizando operaciones separadas;
no debe confundirse con esta rotación transaccional ni habilitarse en producción.
No hay proveedor exclusivo real validado: el gestor transaccional confía en un
proveedor inyectado que garantice exclusividad, limpieza, UTC y aislamiento.

`exclusive-pool-provider.js` prepara ese puerto sin importar mysql2 ni crear pool
o conexión. Recibe `pool.getConnection`, `verifySession` asíncrono y `timeoutMs`;
el comprobador confiable debe retornar exactamente `true` tras verificar limpieza,
UTC y aislamiento. **No se proporciona comprobador real**: `true` es una aserción
del inyectador, no una verificación independiente del adaptador. El contrato exige
pool exclusivo, sin reconexión automática y con `release()` síncrono; no es posible
garantizar esas propiedades frente a un pool defectuoso o malicioso. Un release
asíncrono se rechaza y destruye, pero no se puede cancelar su eventual efecto tardío.
Se destruyen conexiones tardías o inciertas; la liberación queda bajo control del
gestor. No se conecta este proveedor al arranque ni al pool de readiness.

La prueba estática de 004 comprueba comentarios y presencia del plan, no ejecuta
ni valida el trigger. Requiere ensayos reales separados y autorizados sobre
inmutabilidad, transición, TTL, rollback, concurrencia, permisos y purga.

Los repositorios de sesiones están probados solo con dobles de MySQL. No hay permisos concedidos ni conexión real en esta fase; la propuesta de permisos mínimos está en `Backend/README.md`.

`commit-reconciliation.js` prepara únicamente la reconciliación del alta inicial
de login tras `COMMIT_UNKNOWN`: nueva `run` del gestor, lecturas bloqueantes por
los ID existentes de sesión, renovación y correlación de auditoría; si coinciden,
revoca sesión y familia en una transacción idempotente. Una lectura vacía, conflicto,
error o commit incierto de la revocación es inconcluso, no demuestra rollback ni
revocación. El login aislado siempre responde 503 en ese camino, sin credenciales;
no se reintenta el alta. No se integra en rotación: su flujo actual no dispone de
la misma correlación de auditoría, y no se ha definido ese contrato. La auditoría
de la propia revocación, el comportamiento ante caída del proceso, visibilidad,
bloqueos, privilegios y aislamiento requieren diseño y validación real autorizada.
La conexión nueva y exclusiva dependen del proveedor inyectado; no se acreditan por
estas pruebas.

`postcommit-validity.js` consulta sesión y renovación bajo `FOR SHARE` y después
el reloj `UTC_TIMESTAMP(6)` en otra `run`. Login y rotación aislados no emiten si
falla la consulta, la vigencia, el reloj o el commit de esta transacción de lectura.
Una `run` de solo lectura también hace commit. El proveedor inyectado debe entregar
una conexión física nueva, exclusiva, UTC y sin reconexión: este módulo no lo prueba.
La observación es puntual: el tiempo puede vencer o el estado cambiar durante el
commit de la lectura o después, antes de entregar la respuesta; no se garantiza
vigencia continua. `Date` trunca microsegundos; se requieren ensayos reales del
driver, configuración UTC y precisión. La expiración o fallo postcommit no revierte
el commit anterior y puede dejar un estado persistido sin credenciales entregadas.

El adaptador JWT independiente usa el reloj síncrono de Node (`jsonwebtoken` y
`Date.now`), no el reloj MySQL. Requiere sincronización, límites de deriva y diseño
de fallos antes de integrarse; esta preparación no modifica su emisión ni validación.
