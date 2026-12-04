# Propuesta de persistencia RF-01 — diseño, NO EJECUTAR

Propuesta para revisión, no SQL ejecutable ni autorización de migrar. Conserva las
diez tablas de `001`, incluidas `sesiones`, `renovaciones_sesion` y la única tabla
de auditoría **`auditoria_autenticacion`**, comprobada en `001-esquema.sql:147`.
`versiones_esquema` es infraestructura de `000`, no otra tabla de auditoría.

**Actualización prevalente:** el usuario prioriza transacciones propiedad de Node
(opción B). `contrato-transacciones-opcion-b.md` sustituye cualquier referencia
inferior a la ventana de fallos o al propietario de transacción que resulte distinta.
Fallos cuentan desde su confirmación; los riesgos de EXECUTE parcial siguen sin
resolver y bloquean implementación. 004 depende de 002; 003 sigue bloqueada.

## Parámetros aprobados

UTC; reservas 30 s; ventana móvil 15 min; hasta 5 fallos por correo y 30 por IP;
JWT 15 min, tolerancia de reloj 30 s, sesión absoluta 8 h sin tolerancia extra;
CSRF previo 15 min y autenticado hasta expiración absoluta de sesión; retención de
intentos hasta al menos 24 h después de vigencia; bcrypt coste 12. Secretos en
`.env` privado solo local y gestor externo en producción, nunca en código ni logs.
La reserva limita solicitudes en curso además de fallos: puede denegar temporalmente
antes de llegar a cinco fallos; un éxito no borra fallos anteriores.

## Tablas e índices propuestos para 004

Nombres y tipos son diseño pendiente de convertir a DDL revisado; no modifican 001:

* `intentos_autenticacion`: `solicitud_id BINARY(16) NOT NULL`, `ambito`
  ASCII binario (`correo`/`ip`), `clave_version SMALLINT UNSIGNED`,
  `clave_hmac BINARY(32)`, `reservada_en DATETIME(6)`, `vence_en DATETIME(6)`,
  `estado` (`pendiente`, `fallido`, `exito`), `confirmada_en DATETIME(6)` NULL.
  PK `(solicitud_id, ambito)` asegura dos ámbitos distintos por solicitud; índice
  `(ambito, clave_version, clave_hmac, reservada_en)` para ventana; índice
  `(vence_en, solicitud_id)` para mantenimiento. CHECK de ámbito, estado,
  fechas, vencimiento máximo 30 s y coherencia pendiente/confirmación. Ambos
  registros de solicitud se crean y finalizan juntos bajo transacción.
* `intentos_coordinacion`: `ambito`, `clave_version`, `clave_hmac` con mismos
  tipos; `actualizada_en DATETIME(6)`; PK `(ambito, clave_version, clave_hmac)`,
  índice `(actualizada_en)` para mantenimiento. Filas son cerrojos, no contadores;
  no almacenar correo, IP, contraseña ni tokens. Ambas tablas InnoDB.

HMAC-SHA-256 con claves separadas y versionadas, ámbito incluido en mensaje,
correo normalizado e IP canónica obtenida de proxy confiable. Claves accesibles
solo al servicio; índices son pseudónimos, no datos anónimos. La configuración
de versiones activas es uniforme en todas las instancias: si falta una, cerrar.

## Transacciones y rutinas propuestas

Contratos lógicos, no implementaciones: `reservar_intento`, `finalizar_intento`,
`crear_sesion`, `rotar_renovacion`, `revocar_sesion`, `consultar_sesion` y
`purgar_intentos`. No se concede UPDATE directo a la app: DEFINER bloqueado de
mínimo privilegio y EXECUTE por rutina; rutina de purga con definer separado.
Aplicar mismas garantías si se elige otro mecanismo equivalente tras revisión.

1. **Reserva:** conexión dedicada sin transacción previa, UTC autoritativo; derivar
   pares (ámbito, versión, HMAC) de todas las versiones activas. Crear/asegurar y
   bloquear filas de coordinación en orden total determinista. Bajo lecturas
   actuales bloqueantes y aislamiento explícito, contar por ámbito fallos de
   `(ahora-15 min, ahora]` y pendientes no expiradas; por solicitud contar solo una
   vez entre versiones. Si hay 5/30, no insertar; si no, insertar dos pendientes con
   vencimiento `ahora+30 s` y COMMIT juntos. Mantener el bloqueo mediante el conteo
   y ambas inserciones. Durante rotación, todas las instancias bloquean y consultan
   ambas versiones antes de cambiar escritura; conservar antigua hasta agotar ventana
   y reservas. No reiniciar límites si falta la clave: rechazar hasta recuperar.
2. **Finalización:** tras bcrypt, bajo las mismas coordinaciones bloquear ambas
   reservas; exigir pendientes, igual solicitud, reloj anterior a vencimiento y
   exactamente dos filas. Fallo: marcar ambas fallidas y COMMIT. Éxito: validar
   usuario habilitado, verificado no futuro y rol actual bajo bloqueos adecuados,
   marcar ambas exitosas y crear sesión, renovación inicial y auditoría de éxito en
   la misma transacción; solo emitir cookies tras COMMIT confirmado. Una reserva
   vencida jamás confirma ni crea sesión. Fallos de infraestructura no se disfrazan
   de credenciales equivocadas. El detalle de bloqueo con cambios simultáneos de rol
   debe implementarse y probarse para evitar TOCTOU.
3. **Rotación:** bloquear sesión y renovación en orden uniforme, comprobar hash,
   vigencia, usuario/rol y expiración estricta de sesión. Consumir la renovación,
   insertar sucesora con hash y expiración no posterior a sesión, auditar y COMMIT
   juntos. Reutilización conocida revoca sesión y familia en transacción confirmada;
   dos solicitudes concurrentes pueden ocasionar una respuesta inicial exitosa, pero
   al detectar la segunda reutilización se revoca toda la sesión, incluido el sucesor.
   `me` valida JWT, sesión, usuario y rol actuales siempre; revocación invalida
   siguientes autorizaciones incluso con JWT aún vigente.
4. **Purga:** procedimiento separado sin límite temporal suministrado por invocador;
   umbral UTC de 24 h posterior al final de vigencia, siendo fin al menos el máximo
   de `reservada_en+15 min`, `vence_en` y eventual finalización. No borrar filas
   activas; borrar coordinación solo con exclusión mutua y sin solicitudes ni
   transición HMAC relacionadas. Lotes, retención y auditoría verificables.

Solo operaciones comprobadas y COMMIT confirmado conceden acceso. En error se hace
ROLLBACK; ante COMMIT incierto, desconexión o pérdida de respuesta no se reintenta
ciegamente ni se afirma éxito: reconciliación segura pendiente y respuesta cerrada.
Deadlocks requieren reintento limitado solo cuando rollback sea inequívoco. El
orden de bloqueos, carreras de purga y comportamiento InnoDB requieren prueba real.

**Bloqueo de diseño importante:** si una rutina ejecuta START TRANSACTION/COMMIT,
MySQL puede confirmar implícitamente una transacción previa del llamador; el caso
003 no tiene barrera fiable demostrada. Ninguna rutina nueva con transacción interna
se considera segura por asumir `autocommit=1` o conexión limpia. Antes de usarla se
necesita contrato y garantía verificable de propiedad de conexión/transacción o
alternativa aprobada; sin solución, no implementar ni invocar. DDL tiene commits
implícitos y no queda protegido por transacción DML.

## Permisos propuestos

App: SELECT por columna de `usuarios`, `roles`, `credenciales` según matriz y
EXECUTE solo operaciones de sesión/intentos autorizadas; sin DDL, DELETE, UPDATE
directo ni privilegios globales. Rutinas de sesión: definer sin login y privilegios
SELECT/INSERT/UPDATE por tabla/columna únicamente para las operaciones; auditar por
INSERT mínimo en `auditoria_autenticacion`, nunca UPDATE/DELETE. Purga: identidad
invocadora solo EXECUTE; definer distinto con SELECT/DELETE mínimos sobre intentos
y coordinación y sin acceso a credenciales. Migrador temporal DDL y registro,
auditor SELECT independiente y acceso limitado a datos personales; verificar roles
heredados, PROXY, privilegios efectivos y semántica real de MySQL antes de GRANT.
La matriz completa está en `matriz-permisos.md`; no hay concesiones realizadas.

## 004 independiente de 003: propuesta de historial

No renumerar, editar ni registrar falsamente `003`; no exigir secuencia numérica
contigua. `versiones_esquema` usa PK por versión y no obliga contigüidad: tras
comprobar `000`–`002` aplicadas, checksums, estructura y roles, 003 debe permanecer
ausente/no aplicada y `004` ausente. Autorizar explícitamente `004` como dependencia
de `002`, no de `003`; registrar su checksum y estados `en_progreso`/`aplicada` o
`fallida` en su propia fila. La ausencia de `003` no equivale a una migración aplicada;
un eventual 003 posterior conserva su identidad y requiere revisión de compatibilidad
y orden parcial. No insertar registro de 003 para saltarla.

Esto requiere un cambio futuro revisado de guardia, lista FILES, política de
dependencias, verificación de objetos adicionales y tests del ejecutor. `main()`
está deshabilitado incondicionalmente y no debe activarse ni eludirse ahora. Si
hay DDL parcial, desconexión o checksum discrepante, detener, conservar evidencia,
inspección independiente y autorización humana: nunca repetir o reparar ciegamente.

## Archivos futuros y orden de implementación

1. Diseñar DDL y rutinas en una futura `004` revisada, `RUNBOOK.md`,
   `DECISIONES-RF01.md`, guardia y pruebas de migración; acordar propiedad de
   transacción y no alterar archivos `000`–`003` ni su historial.
2. Tras autorización independiente, adaptar `ejecutor_controlado.py` y sus tests
   manteniendo bloqueo hasta revisión explícita; ensayar solo en entorno aislado
   aprobado. No crear ni modificar objetos durante esta fase documental.
3. Adaptar `autenticacion/repositories/{sessions,users}.js`, nuevo repositorio de
   intentos, `services/{attempts,login,session-manager,access-token}.js`, cookies,
   CSRF, rutas y Gateway; no activar aún el login real.
4. Añadir pruebas de unidad/integración, de permisos e instancia aislada; revisar
   `Backend/README.md`, contrato RF-01 y los 36 casos del plan. Habilitación del login
   solo tras aprobación separada de pruebas, seguridad, permisos y operación.

## Criterios de aceptación

* Conservar 119 pruebas existentes y los 36 casos planificados; añadir pruebas de
  concurrencia real, recuperación, caducidad exacta de 30 s, ventana móvil y
  rotación HMAC cruzando versiones, sin reiniciar límites.
* En 004 aplicada tras 002, registro exacto por checksum sin marca de 003; objeto
  o hash inesperado, transacción previa incierta y DDL parcial detienen operación.
* Verificar transacciones completas y rollback; reutilización concurrente revoca
  toda la sesión, respuestas perdidas no autorizan reintento ciego, permisos impiden
  reactivación, DELETE directo y modificación/borrado de auditoría.
* Confirmar JWT 15 min/tolerancia 30 s sin ampliar sesión 8 h, CSRF previo y
  autenticado, reloj UTC, rechazo de fecha futura, IP confiable y cookies separadas.
* Evidencia de revisión de seguridad, permisos efectivos, pruebas bajo carga bcrypt
  12, retención/purga y fallo cerrado. No usar valores ni datos reales en pruebas.
