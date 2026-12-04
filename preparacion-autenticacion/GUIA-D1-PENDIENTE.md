# RF-01 D.1: preparación futura, no ejecutable

Esta guía no autoriza conexiones, aprovisionamiento, SQL, migraciones, pruebas
reales ni despliegue. `main()` sigue bloqueado; 003 no es aplicable y 004
continúa comentada y fuera de `FILES`. No modificar el esquema ni eludir estos
bloqueos. El plan existente de 36 casos se conserva sin cambios.

## Lista futura para operador en Windows CMD

No ejecutar durante D.1. Antes de cualquier comando efectivo debe aprobarse por
separado el entorno y cada operación, terminarse y revisarse el procedimiento
operativo, y disponer de recuperación, exclusión de concurrencia y responsable.
No hay aquí instrucciones funcionales para crear el esquema o ejecutar migraciones.

1. Revisar identidad del proveedor y versión exacta MySQL, instalación, cliente,
   integridad, TLS y verificación del nombre de servidor; no asumir que un puerto
   o un nombre identifica la instancia. Documentar también zona horaria UTC y
   conversiones del proveedor, incluidas fechas y precisión.
2. Revisar contenido, procedencia y SHA-256 de guardia, manifiestos y migraciones
   contra valores aprobados independientemente por una persona. En CMD, una futura
   revisión local puede usar `certutil -hashfile "RUTA_REVISADA" SHA256`; el resultado
   no es una aprobación ni acredita que los bytes usados después sean idénticos.
3. Acordar y registrar fuera de banda UUID del servidor, usuario y host efectivos,
   destino aislado, privilegios mínimos y responsable. Tras autorización específica,
   cotejar identidad antes y después con evidencia independiente; detener ante
   visibilidad insuficiente, diferencia, conexión distinta o DDL concurrente.
4. Solo tras autorización humana separada, un operador deberá aprovisionar el
   esquema aislado y las identidades mediante un procedimiento aún por aprobar.
   No reutilizar bases existentes ni inferir permisos a partir de nombres.
5. Diseñar y aprobar la ejecución controlada de 000, luego 001 y luego 002,
   comprobando antes y después registros, hashes, inventario, roles y resultados.
   000 es inicialización especial; no inventar su registro ausente. 003 permanece
   bloqueada; 004 no tiene procedimiento autorizado. La comparación diagnóstica
   actual nunca habilita estas operaciones.
6. Comprobar resultados y códigos de salida, preservando evidencia sin secretos;
   ante error, metadatos ambiguos, DDL parcial, desconexión o COMMIT incierto,
   detener inmediatamente. No reintentar ni reparar automáticamente: conservar
   evidencia y solicitar reconciliación y autorización humana independientes.
  7. Diseñar y autorizar ensayos reales aislados del proveedor MySQL: privilegios
   efectivos y visibilidad, CHECK, FK, colaciones, tipos y defaults, aislamiento,
   concurrencia, tiempos UTC, expiración y errores de conexión/COMMIT. Los mocks
   no demuestran el comportamiento del motor ni la completitud de metadatos.

Las contraseñas deben introducirse por un mecanismo privado aprobado, nunca en
argumentos, historial, archivos públicos, documentación, salidas o logs. No
registrar tokens, datos personales innecesarios ni credenciales. Definir custodia,
retención y acceso a la evidencia antes de realizar cualquier ensayo.

## Pendientes técnicos

- La comparación estructurada es parcial y siempre rechaza autorizar. Contrasta
  literalmente grafías de tipos seleccionados, charset/cotejamiento declarados,
  EXTRA, ausencia literal de expresiones generadas, defaults explícitos `0`,
  nombres de CHECK y columnas/reglas de FK. No
  normaliza alias, expresiones CHECK ni defaults implícitos o `TRUE`; tampoco
  acredita propiedades restantes de FK, roles, versiones, visibilidad o
  consistencia. Una coincidencia parcial no es equivalencia de esquema y los
  mocks no validan representaciones reales de MySQL. La comparación de expresión
  vacía no demuestra semántica ni cobertura de columnas generadas. La ausencia o ambigüedad de
  metadatos no autoriza migraciones.
- El gestor legado no es apto para composición real. La composición aislada
  exige una fachada inmutable creada por `createSessionAccessToken`, con solo
  `signForSession` y `verifyForSession`; rechaza el adaptador mixto y objetos
  imitados. La barrera permanece cerrada y no usa esa fachada para emitir ni
  verificar credenciales. La identidad de fábrica solo acredita procedencia en
  este proceso: no demuestra seguridad de las dependencias, ni obliga a futuras
  composiciones a utilizarla, ni impide importar la API antigua directamente.
  La futura integración requiere revisión independiente y pruebas de extremo a
  extremo de sesión y expiración antes de cualquier habilitación autorizada.
- La revisión de fechas no es exhaustiva. El endurecimiento del gestor legado
  solo rechaza conversiones implícitas de expiraciones; no acredita precisión,
  UTC del driver, protección completa ni seguridad de ese gestor.
- Para reconciliar una rotación de renovación con COMMIT incierto y su auditoría
  se requiere estudiar una correlación persistente única por operación, sus
  límites, transacción, reutilización y retención sin guardar secretos. El esquema
  actual no demuestra dicha correlación: cualquier nuevo campo, índice o tabla
  requiere contrato, diseño, migración y aprobación previos; no se modifica aquí.

## Correlación propuesta: diseño pendiente de decisión

Evidencia concreta: `001-esquema.sql:79-109` liga cada renovación a sesión,
pero no registra predecesor, sucesor ni operación; `:147-164` define
`correlacion_id` nullable con índice no único, sin FK a sesión o renovación.
Por ello múltiples auditorías pueden compartirlo y una auditoría no acredita
por sí sola qué sesión o renovación corresponde. El alta en
`verified-session-transactional.js:13-17` escribe sesión, renovación y
auditoría; `rotation-transactional.js:15-20,91-100` consume/inserta o revoca
sin auditoría ni correlación de operación. `commit-reconciliation.js:35-58`
infiere la rotación por filas y hash, no por una auditoría transaccional; el
prototipo de login consulta correlación (`:61-82`), pero el índice no garantiza
unicidad ni vínculo con los IDs. Su revocación tampoco registra auditoría durable.
Una fila ausente, visibilidad parcial, error o COMMIT desconocido **no** prueba
rollback: resultado inconcluso, sin credenciales y sin reintento automático.

Propuesta conceptual, no contrato ni migración, DDL únicamente comentado:

```sql
-- CREATE TABLE operaciones_auth (
--   operacion_id BINARY(16) NOT NULL PRIMARY KEY,
--   tipo VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
--   usuario_id BIGINT UNSIGNED NOT NULL,
--   sesion_id BINARY(16) NOT NULL,
--   anterior_id BINARY(16) NULL, sucesora_id BINARY(16) NULL,
--   resultado VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
--   ocurrido_en DATETIME(6) NOT NULL,
--   KEY ix_op_sesion (sesion_id), KEY ix_op_anterior (anterior_id),
--   KEY ix_op_sucesora (sucesora_id),
--   FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
--   FOREIGN KEY (sesion_id) REFERENCES sesiones(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
--   FOREIGN KEY (anterior_id) REFERENCES renovaciones_sesion(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
--   FOREIGN KEY (sucesora_id) REFERENCES renovaciones_sesion(id) ON DELETE RESTRICT ON UPDATE RESTRICT
-- ) ENGINE=InnoDB;
-- ALTER TABLE auditoria_autenticacion ADD COLUMN operacion_id BINARY(16) NULL;
-- ALTER TABLE auditoria_autenticacion ADD UNIQUE KEY uq_audit_operacion (operacion_id);
-- ALTER TABLE auditoria_autenticacion ADD FOREIGN KEY (operacion_id)
--   REFERENCES operaciones_auth(operacion_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
```

La PK impone unicidad de operación; UNIQUE nullable no obliga a registrar
auditoría ni evita múltiples NULL. Las FK individuales no prueban que usuario,
sesión y ambas renovaciones pertenezcan entre sí: hacen falta claves compuestas
y FK adicionales o validación bajo bloqueos, invariantes y pruebas aprobadas.
Tampoco impiden dos operaciones sobre una misma renovación: el consumo
condicional y bloqueo siguen siendo obligatorios; evaluar unicidad del
predecesor solo para rotaciones exitosas sin impedir registrar reutilización.
Definir CHECK de tipos/resultados y combinaciones de IDs tras acordar contrato;
no asumir que estos comentarios son DDL completo o aplicable.

Generar ID aleatorio único antes de la operación, no derivado de credenciales;
conservarlo en un registro de trabajo durable independiente **antes** del
COMMIT, con IDs no secretos y estado pendiente. Si ese registro falla, cerrar
sin iniciar; si su ACK es incierto, detener y reconciliar el propio registro.
Debe sobrevivir caída del proceso, ser accesible a un reconciliador separado,
admitir escritura idempotente y proteger identidad y concurrencia. Su tecnología,
atomicidad y seguridad requieren decisión y prueba; una cola en memoria, log o
la misma transacción incierta no bastan. En la transacción principal, login
crea sesión/primera renovación; rotación consume anterior y crea sucesora;
revocación marca sesión/familia. Cada resultado persistido crea operación y
auditoría vinculada atómicamente, con actor, sujeto, motivo y UTC. Rechazos sin
sesión conocida requieren contrato separado: el DDL propuesto no los cubre.
El reconciliador, con nueva conexión exclusiva y locks, verifica identidad,
operación, auditoría, sesión y vínculos exactos; inconsistencias o ausencia son
inconclusas. Si confirma el resultado, una revocación de seguridad y su propia
operación/auditoría deben ser atómicas e idempotentes; un segundo COMMIT incierto
queda pendiente durable, nunca se declara confirmado. Solo cerrar el trabajo
tras evidencia durable; sin emitir ni reconstruir tokens. Coordinar colisiones,
duplicados, carreras y caída entre ambos almacenes mediante estados y pruebas.

Retención, borrado, conservación legal, acceso y plazo máximo de pendientes:
decisión humana con revisión jurídica. Opciones: retención acotada con borrado
controlado, archivo restringido, o conservación por obligación legal; ninguna
queda elegida. Evitar secretos, hash de renovación, tokens y datos personales
innecesarios en el registro de trabajo y evidencia; cifrado, mínimo privilegio y
custodia auditada requieren aprobación. No convertir correlación en credencial.

## JWT: prohibición futura verificable

`access-token.js:9-65,83` aún exporta `createAccessToken` con `sign/verify`
legacy; la fachada de `:68-76` limita métodos pero no impide importaciones
directas. Antes de integrar: retirar o hacer privado ese export y sus llamadas,
o aislarlo en módulo de pruebas no desplegable; regla estática de imports y
prueba negativa de export/API más pruebas de integración del artefacto final.
En el gateway, verificar algoritmo, issuer, audience, expiración y vínculo con
sesión vigente/revocada en servidor; no aceptar JWT solo por firma. Definir
fallo cerrado ante indisponibilidad, sincronización de reloj y verificación de
rol actual. No habilitar composición hasta revisión y autorización separadas.

## Protocolo futuro de ensayo real: NO ejecutar ahora

Este ensayo es **independiente de 000, 001, 002 y 004**; no aplica ninguna
migración ni usa el ejecutor o recolector RF-01. Los 36 casos existentes quedan
separados y sin ejecutar. Todo lo siguiente es propuesta: requiere autorización
específica para inspección, aprovisionamiento, fallos y limpieza. No ejecutar ahora.

1. Aprobar por escrito responsable, proveedor aislado, versión, TLS con CA y
   verificación de nombre, backup/recuperación, presupuesto, red y exclusión de
   DDL concurrente. Crear exclusivamente con autorización separada una base nueva
   vacía de ensayo, distinta de toda base existente y de la allowlist actual, y
    cuentas nuevas: aprovisionador temporal de mínimo DDL y dos identidades de
    ensayo con mínimo DML y lectura necesarios. No reutilizar identidades ni privilegios globales; demostrar
   grants efectivos/roles y negativas, visibilidad y ausencia de acceso cruzado.
2. En CMD, tras aprobar destino y cliente, ejemplo esquemático no ejecutable sin
   sustitución y sin credenciales en argumentos:
   `"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" --no-defaults --skip-reconnect --host=HOST_APROBADO --port=3307 --user=USUARIO_APROBADO --ssl-mode=VERIFY_IDENTITY --ssl-ca=RUTA_CA_APROBADA --password`
   Introducir contraseña interactivamente en consola privada; no utilizar
   `--password=...`, variables, redirecciones, historial, logs o archivos de
   contraseñas. No usar privilegios administrativos para pruebas de aplicación.
   Identificar independientemente antes y después de cada fase con
   `SELECT @@server_uuid, @@port, VERSION(), DATABASE(), CURRENT_USER(), CONNECTION_ID(), UTC_TIMESTAMP(6);`
   Cotejar UUID, cuenta/host, base, TLS y conexión con aprobación fuera de banda;
   registrar identidad no sensible, detener ante diferencia, reconexión, UUID
   desconocido, permisos o visibilidad insuficientes. El comando no acredita TLS
   ni ausencia de intermediarios por sí solo. Sin prueba de aislamiento detener.
3. Una vez verificados UUID, cuenta y ausencia del esquema propuesto de ensayo,
   y únicamente tras autorización de creación, el operador humano prepara una
   tabla InnoDB dedicada y dos filas sintéticas; este DDL **no es migración**:

   ```sql
   -- PROPUESTA NO EJECUTAR; seleccionar únicamente el esquema aislado aprobado.
   -- CREATE TABLE ensayo_bloqueos_rf01 (id INT PRIMARY KEY, valor INT NOT NULL,
   --   instante DATETIME(6) NOT NULL) ENGINE=InnoDB;
   -- INSERT INTO ensayo_bloqueos_rf01 VALUES
   --   (1, 0, '2030-01-01 00:00:00.123456'),
   --   (2, 0, '2030-01-01 00:00:00.654321');
   ```

   Aprobar nombre exacto y GRANT por columna por separado. Expectativa: dos filas,
   sin información real. No usar base histórica ni definitiva. Sin autorización
   y procedimiento de recuperación, detener; DDL puede confirmar implícitamente.
4. Con proveedor físico aislado aprobado, sin reconexión automática ni pool
   compartido, probar UTC de sesión/servidor, `UTC_TIMESTAMP(6)`, roundtrip de
   `DATETIME(6)` y límites de microsegundos, conversiones y precisión del driver
   —Date de JavaScript no conserva microsegundos—; no afirmar precisión por mocks.
   Consultas propuestas de lectura (NO EJECUTAR):
   `SELECT @@session.time_zone, UTC_TIMESTAMP(6);` y
   `SELECT id, DATE_FORMAT(instante,'%Y-%m-%d %H:%i:%s.%f') FROM ensayo_bloqueos_rf01 ORDER BY id;`.
   La segunda debe conservar exactamente `.123456` y `.654321`; contrastar con la
   lectura del proveedor sin revelar secretos. La excepción de TLS sin cifrado solo
   es admisible en desarrollo loopback aprobado; con TLS, usar DNS coincidente con
   certificado, no suponer que una IP valida identidad del servidor.
   Dos conexiones identificadas e independientes, barreras explícitas y tiempos
   acotados. En dos terminales CMD privadas con identidades de ensayo, conexión
   exclusiva y sin reconexión, propuestas para la fila 1 (NO EJECUTAR):

   ```sql
   -- A: START TRANSACTION;
   -- A: SELECT id, valor FROM ensayo_bloqueos_rf01 WHERE id=1 FOR SHARE;
   -- B: START TRANSACTION;
   -- B: SELECT id, valor FROM ensayo_bloqueos_rf01 WHERE id=1 FOR UPDATE;
   -- A: ROLLBACK;
   -- B: ROLLBACK;
   ```

   B debe esperar hasta
   COMMIT/ROLLBACK de A; repetir orden inverso y conflicto de dos `FOR UPDATE`.
   Verificar aislamiento efectivo, expiración, carreras de última renovación,
   bloqueos, deadlock/timeout y ausencia de éxito doble con estado final auditado.
   Comparar permisos por cuenta y probar ausencia de acceso a otros esquemas;
   registrar código exacto del error sin asumir que todo error demuestra permisos.
5. Para COMMIT desconocido acordar proxy de fallos dedicado a la conexión de
   ensayo, instalado y controlado por operador, sin tocar red ajena: barrera
   instrumentada confirma recepción de COMMIT por proxy y corta solo la respuesta
   antes de entregarla al cliente. Repetir caso separado cortando antes de enviar
   COMMIT; registrar marcas, IDs de conexión, estado del proxy y código del
   cliente sin payload sensible. El corte no demuestra por sí solo commit ni
   rollback; inspección independiente tras estabilizar la sesión, con locks,
   determina evidencia; si no es concluyente conservar pendiente. Aprobar antes
   el instrumento, su prueba de reversibilidad y recuperación; no matar servidor,
   procesos ajenos ni alterar datos compartidos. Probar también caída del
   reconciliador y segundo COMMIT incierto sin declarar éxito ficticio.
6. Custodiar evidencia mínima cifrada, hashes, permisos, tiempos y resultados
   redactados; no capturar contraseñas, tokens, hashes de secreto ni datos reales.
   Detener ante cualquier desviación y escalar; no eliminar datos ni cuentas ni
   limpiar infraestructura sin aprobación humana separada, inventario y
   verificación de UUID/destino. Documentar retención y limpieza antes de ensayar.
