# Backend — RF-01 (MVP)

> **Estado vigente:** el servidor compone el runtime transaccional únicamente
> con `NODE_ENV=development`, `AUTH_RF01_ENABLED=true` y
> `AUTH_LOCAL_LOOPBACK_ONLY=true`. Auth escucha en 127.0.0.1; Gateway también
> por defecto, con una opción explícita de demostración LAN descrita abajo. El
> límite por IP es compartido por todas las solicitudes de esta máquina. No
> habilitar hasta validar las condiciones de seguridad y el flujo real. El
> registro público de clientes está implementado como candidato, pero sigue
> desactivado (`AUTH_REGISTRO_CLIENTE_CANDIDATO=false`) y sin validar en MySQL
> real. Las secciones históricas no acreditan funcionamiento real ni autorización
> para emitir credenciales.

## Gateway para demostración LAN de desarrollo

Por defecto `GATEWAY_HOST=127.0.0.1`. Para la demostración, configurar en el
entorno local `NODE_ENV=development`, `GATEWAY_HOST=<IPv4 privada de esta máquina>`
y opcionalmente `GATEWAY_PORT=4000`, y arrancar `npm run dev:gateway` desde
`Backend`. La dirección debe estar asignada a una interfaz de red local no
loopback y pertenecer a 10/8, 172.16/12 o 192.168/16. No se aceptan comodines,
hostnames, direcciones públicas ni IPv6; fuera de development solo se permite
loopback. Una configuración inválida o un puerto ocupado impiden el arranque.
El Gateway escucha en la IP elegida y en 127.0.0.1 con el mismo puerto; si falla
uno de los listeners se cierran ambos. Auth y los demás servicios no se exponen
por esta opción. Las llamadas internas y el dashboard conservan loopback y sus
controles de autenticación y autorización existentes. `/api/interno` solo admite
conexiones cuyo socket proviene de loopback, sin confiar en `X-Forwarded-For`,
además de conservar la validación HMAC existente. La misma restricción cubre
los prefijos internos de Catálogo, Pedidos y Pagos accesibles por proxies.

El transporte LAN del Gateway sigue siendo HTTP sin cifrar: solo para una red
de confianza y datos de demostración, nunca producción ni credenciales reales.
HTTPS sigue siendo obligatorio en despliegue. Deshacer la configuración o usar
`GATEWAY_HOST=127.0.0.1` y reiniciar para cerrar el acceso LAN. No se modifican
reglas de firewall. Pruebas focalizadas: `npm test -- --runTestsByPath
tests/gateway-listeners.test.js tests/gateway-interno-proxy.test.js
tests/gateway-dashboard.test.js`.

## Estado del MVP

El módulo 1 tiene implementación funcional **preparada y cerrada por defecto**. Con
`AUTH_RF01_ENABLED=true`, configuración de base válida y el esquema de
`base-datos-mvp/` aplicado y verificado, el flujo real es:

`AdminWeb → Gateway (4000) → Autenticación (4001) → MySQL 8.4.13 (3307)`

Endpoints implementados:

| Método | Ruta | Función |
|---|---|---|
| POST | `/api/auth/login` | Login de administrador/cajero, cookies HttpOnly y CSRF |
| POST | `/api/auth/refresh` | Rotación de renovación de un solo uso |
| POST | `/api/auth/logout` | Revocación de sesión y borrado de cookies |
| GET | `/api/auth/session` | Verificación de sesión y rol en servidor |
| POST | `/api/auth/register` | Registro de clientes (solo con identidad MySQL separada) |
| POST | `/api/auth/email-verifications/confirm` | Verificación de correo |
| POST | `/api/auth/email-verifications/resend` | Reenvío silencioso |
| POST | `/api/auth/password-recovery/request` | Solicitud silenciosa de recuperación |
| POST | `/api/auth/password-recovery/confirm` | Cambio de contraseña y revocación de sesiones |

Seguridad aplicada: bcrypt coste 12, consultas parametrizadas, JWT HS256 de 15
minutos ligado a la expiración de la sesión, sesión máxima de 8 horas,
renovación rotativa de un solo uso, revocación, autorización por rol en el
servidor, CSRF de doble envío y control de intentos (5 por correo / 30 por IP
cada 15 minutos). El registro público usa una cuenta MySQL distinta y un trigger
que impide crear administradores o cajeros.

**Sin `AUTH_RF01_ENABLED=true` todo responde 503 y no se emiten credenciales.**
El correo es simulado en desarrollo y escribe en `.dev-outbox/emails.jsonl`; no
se envían mensajes reales ni se muestran códigos en respuestas o consola.

Instrucciones manuales completas, en orden y sin ejecutar: `base-datos-mvp/COMANDOS-CMD.md`.
Las secciones siguientes describen la etapa anterior de preparación y bloqueos;
se conservan como historial y no contradicen el estado MVP descrito aquí.

### Módulo 07 · Notificaciones (RF-07) y repartidores (RF-11)

Servicios candidatos, apagados por defecto. Sin `RF11_REPARTIDORES_CANDIDATA=true`
la asignación de repartidor responde 503; sin `NOTIFICACIONES_ENABLED=true` el
servicio de Notificaciones y sus rutas responden 503 y Pedidos no compone el
cliente de notificaciones.

- **Notificaciones:** servicio independiente en `notificaciones/` (puerto 4005,
  base `basicmarket_notificaciones_mvp`). Persiste eventos con clave idempotente
  SHA-256 (pedido+evento+destinatario+canal) y adaptadores de correo/WhatsApp que
  escriben en `.local/notificaciones-outbox.jsonl` (`simulada`); no envía nada
  real. Eventos: confirmación, preparación, retiro, reparto, entrega y
  cancelación. Consulta del cliente: `GET /api/notificaciones`.
- **Repartidores:** en `pedidos/`, el administrador asigna o reasigna con
  `POST /api/pedidos/:id/repartidor` a pedidos a domicilio en `confirmado` o
  `en_preparacion`; la cuenta se valida contra Auth por la puerta interna
  `GET /api/auth/interno/repartidores/:id` (vía Gateway `/api/interno/auth/...`).
  El repartidor usa `GET /api/pedidos`, `GET /api/pedidos/:id` y
  `POST /api/pedidos/:id/estado` con autorización de propiedad.
- **Migraciones candidatas, no ejecutadas:** `notificaciones/sql/001`–`002` y
  `pedidos/sql/018`–`019`. Requieren respaldo, revisión, permisos mínimos y
  autorización humana; no crear cuentas MySQL.
- **Variables:** `RF11_REPARTIDORES_CANDIDATA`, `NOTIFICACIONES_ENABLED`,
  `NOTIFICACIONES_PORT`, `NOTIFICACIONES_DB_*`, `NOTIFICACIONES_OUTBOX_FILE`,
  `INTERNAL_SERVICE_KEY` (ver `.env.example`).
- **Pruebas:** `tests/repartidores-rf11.test.js`, `tests/repartidores-http.test.js`,
  `tests/notificaciones-notificador.test.js`, `tests/notificaciones-api.test.js`.

La corrección manual de vistas/funciones de guardia RF-05/RF-09, sin reejecutar
migraciones, se documenta en `pedidos/CORRECCION-GUARDIAS-RF09.md`.

---

## Historial: fase inicial de login

Esta estructura contiene dos procesos Express independientes: API Gateway y servicio de autenticación. El Gateway enruta el login a Auth, que escucha únicamente en loopback. Existe un pool MySQL diferido para readiness. Hay adaptadores aislados de bcrypt, JWT, consulta de usuarios y gestión de sesiones, sin conectar al login real, que permanece bloqueado. Las sesiones y renovaciones están implementadas como repositorio y servicios con conexión inyectada, pero no se han ejecutado contra MySQL ni se han conectado a rutas; no se autentica ningún usuario real.

## Contrato inicial de login RF-01

`POST /api/auth/login` recibe JSON con exactamente `correo` y `contrasena`, ambos cadenas. Se recortan espacios alrededor del correo y se convierte a minúsculas sin modificar alias. La contraseña no se transforma; debe ser no vacía y ocupar como máximo 72 bytes UTF-8, sin mínimo adicional. El correo debe tener formato básico válido. Cuerpo inválido, JSON incorrecto o demasiado grande: HTTP 400 `{"error":"Datos inválidos"}`.

El flujo simulado devuelve HTTP 401 `{"error":"Credenciales inválidas"}` indistintamente para usuario ausente, contraseña incorrecta, correo no verificado, usuario inhabilitado o rol distinto de administrador/cajero. Errores de dependencias o transporte: HTTP 503 `{"error":"Servicio no disponible"}`. En ejecución real, toda entrada válida obtiene 503, incluso si los datos son plausibles; no se emiten JWT ni cookies. El éxito 200 se ensaya exclusivamente con repositorio, verificador y emisor inyectados en pruebas; su token simulado no define el contrato definitivo de sesión.

El gateway usa HTTP solo hacia loopback estricto `127.0.0.1` o `[::1]`, sin redirecciones y con timeout de tres segundos. `AUTH_ORIGIN` es opcional y por defecto `http://127.0.0.1:4001`; admite únicamente origen HTTP literal con puerto opcional, sin rutas ni credenciales. Si se cambia `AUTH_PORT`, configurar el origen correspondiente. Es transporte local, no apto para comunicación entre hosts; HTTPS y controles de despliegue siguen pendientes.

El transporte real del Gateway descarta los cuerpos ascendentes: mapea 400 y 401 a sus mensajes genéricos fijos y cualquier otro estado, incluido 200, a 503 genérico. La excepción de éxito simulado solo existe en las pruebas con dependencia inyectada.

Los mensajes genéricos no evitan por sí solos filtraciones de información por tiempo. El flujo de login ya ejecuta siempre la comparación bcrypt, con un hash dummy inyectado cuando el usuario no existe, y admite control de intentos; el hash dummy real y el coste 12 requieren medición antes de habilitar el acceso. Los límites aprobados son 5 fallos por correo y 30 por IP cada 15 minutos, pero aún no existe tabla ni store de intentos aprobado: el puerto predeterminado rechaza toda operación.

El usuario reportó bcrypt 6.0.0 y jsonwebtoken 9.0.3 instalados y 60 pruebas aprobadas antes de esta fase. Los adaptadores aislados usan bcrypt real y JWT HS256 de 15 minutos con clave Buffer inyectada de al menos 32 bytes, emisor y audiencia inyectados; no leen `.env` ni están conectados al arranque. La clave debe proceder de un gestor externo seguro, con suficiente entropía; su longitud por sí sola no la garantiza. El hash dummy sintético se inyecta y su coste debe medirse y revisarse antes de uso real. No se ha definido configuración de variables para activar estos componentes. El acceso web del cajero sigue pendiente de validación con el facilitador.

El adaptador JWT aislado exige `sid` explícito, cadena no vacía, al firmar y verificar, sin imponer un formato de identificador. **`sid` por sí solo no verifica la sesión**: el gestor de sesiones consulta en cada petición protegida el estado de la sesión, del usuario habilitado y verificado y su rol actual, y sin lista explícita solo admite administrador o cajero. La renovación es rotativa y de un solo uso; el token de renovación nunca excede la expiración de la sesión y la sesión no puede superar ocho horas.

El repositorio aislado usa conexión inyectada y consulta preparada; nunca crea una conexión por sí mismo. Para un uso futuro y tras aprobación separada, el mínimo de lectura corresponde a `roles` (`id`, `codigo`), `usuarios` (`id`, `rol_id`, `correo_normalizado`, `habilitado`, `correo_verificado_en`), `credenciales` (`usuario_id`, `hash_bcrypt`), `sesiones` (`id`, `usuario_id`, `creada_en`, `expira_en`, `revocada_en`) y `renovaciones_sesion` (`id`, `sesion_id`, `secreto_hash`, `emitida_en`, `expira_en`, `utilizada_en`, `revocada_en`). No se han concedido permisos; los de readiness no bastan.

## Gestión de sesiones RF-01 — preparada, no conectada

**Fase C parcial, solo simulación:** ante commit incierto de rotación se intenta
reconciliar en otra transacción del gestor inyectado, contrastando sesión,
renovación anterior y sucesora por identificadores existentes y hash; si coinciden,
se intenta revocar la familia. Ante fallo postcommit también se intenta revocar,
tanto en login como en rotación. Ausencia o fallo de lectura, fallo de revocación
o commit incierto de esa revocación son inconclusos, nunca prueba de rollback;
no se repite la operación ni se devuelven credenciales. El proveedor real debe
garantizar independencia física y exclusividad: el mock no lo demuestra. No hay
correlación persistente ni auditoría específica de reconciliación de rotación;
la revocación puede quedar sin confirmar y requiere investigación humana. No se
debe habilitar este flujo hasta resolver auditabilidad y concurrencia real.

**Bloqueos temporales:** la comprobación postcommit preparada exige además dos
flags numéricos estrictos calculados en MySQL con `expira_en > UTC_TIMESTAMP(6)`
para sesión y renovación, en una sentencia posterior a la adquisición de sus
bloqueos. Esto solo está probado con mocks y no garantiza vigencia durante el
commit de lectura ni en la emisión posterior. Otras comparaciones actuales pasan
por `Date` y pierden microsegundos; todavía no se garantiza que ninguna
expiración se amplíe. Son pendientes de seguridad que impiden
habilitar el flujo real; las pruebas simuladas no validan el comportamiento MySQL.
El adaptador JWT aislado ofrece `signForSession(subject, sid, expiresAt)` y
`verifyForSession(token, expiresAt)`: aceptan una fecha absoluta confiable y
acotan `exp` al menor entre 15 minutos y el segundo inferior de esa fecha. Debe
garantizarse externamente un reloj Node UTC confiable, una fecha de sesión nunca
redondeada hacia arriba y la consulta vigente de sesión, usuario y rol; el
adaptador no verifica por sí solo esos requisitos ni sincroniza relojes. La API
anterior `sign`/`verify` se conserva por compatibilidad y **no** limita el JWT
al fin de sesión: no habilitarla para el flujo real. Ninguna de estas APIs está
conectada al login real; faltan integración y validación de seguridad.
La Fase B sigue bloqueada: 003 no ejecutable, 004 comentada y fuera de FILES,
guardia sin nueva aprobación y `main` inhabilitado; no se autorizan migraciones.

`services/transactional-login.js` es un prototipo aislado que requiere gestor,
control transaccional de intentos, sesión verificada, verificador bcrypt, reloj y
aleatoriedad inyectados. Reserva antes de comparar, confirma los fallos y revalida
usuario y credencial bajo bloqueo antes de crear sesión, renovación y auditoría.
El éxito es un resultado interno de prueba, no un contrato HTTP ni JWT. Si la
reserva caduca durante el commit confirmado no devuelve la renovación, aunque
puede quedar una sesión persistida; commit incierto tampoco demuestra rollback.
Las pruebas usan bcrypt y conexiones simuladas, no MySQL. No está conectado al
arranque: faltan proveedor exclusivo validado, migración 004 revisada y aplicada
con autorización, rotación atómica completa, pruebas reales y revisión de seguridad.

Componentes: `autenticacion/repositories/sessions.js` (sesiones y renovaciones), `services/session-manager.js` (alta, renovación, revocación y validación), `services/attempts.js` (límites de intentos), `config/security.js` (constantes aprobadas), `http/cookies.js` y `http/csrf.js`. No hay rutas nuevas: el login real sigue devolviendo 503 y no se emiten cookies.

- **Sesión:** identificador aleatorio de 16 bytes; `expira_en = min(creada + ttl, creada + 8 h, límite absoluto opcional)`. Se valida contra `usuarios` y `roles` en cada petición.
- **Renovación:** token aleatorio de 32 bytes en base64url; en base solo se guarda su SHA-256 en `BINARY(32)` con índice único. El consumo es un único `UPDATE` condicional con `affectedRows = 1` como única prueba de éxito. Si el token existe pero ya fue usado o revocado, o la sesión no está vigente, se revoca la sesión y todas sus renovaciones en la misma transacción y se rechaza. Dos renovaciones concurrentes con el mismo token: solo una puede ganar.
- **Revocación:** idempotente, marca `revocada_en` y revoca las renovaciones; la siguiente validación falla de inmediato.
- **Cookies:** `bm_access` (HttpOnly, `SameSite=Strict`, `Path=/`, `Max-Age=900`), `bm_refresh` (HttpOnly, `SameSite=Strict`, `Path=/api/auth`, `Max-Age` acotado a la sesión) y `bm_csrf` (legible, sin HttpOnly). `Secure` solo con `NODE_ENV=production`; sin `Domain`. Borrado con `Max-Age=0`.
- **CSRF:** doble submit con token de 32 bytes y comparación `timingSafeEqual`; `SameSite=Strict` es defensa adicional, no sustituto. Las rutas reales deberán exigir el header `x-csrf-token`.
- **Intentos actuales de prueba:** ventana de 15 minutos, 5 por correo y 30 por IP; un acceso correcto limpia el contador del correo. El store inyectado en memoria es solo de pruebas y no coordina instancias. El diseño posterior no borra fallos al tener éxito y requiere reservas atómicas; aún no está implementado.

**Propuesta BORRADOR, NO EJECUTAR:** ventana móvil de 15 minutos con reservas coordinadas por correo e IP y HMAC versionado, sin datos en claro. El store actual no implementa reserva atómica ni rotación de claves. Ver `preparacion-autenticacion/migraciones/004-intentos-propuesta.sql`.

**Permisos futuros:** un UPDATE directo por columna no impide reactivar estados. Se propone acceso mediante operaciones controladas y purga mediante rutina sin DELETE directo de mantenimiento; requiere diseño y aprobación separados. Ver matriz de permisos.

**Pendientes:** pruebas concurrentes de bcrypt con coste 12 (la medición individual ya fue reportada: generación 311,489 ms y verificación promedio 331,037 ms; se mantiene el coste 12); aprobación e implementación del store/tabla de intentos; aplicar CSRF y cookies en las rutas reales, incluido el reenvío de `Set-Cookie` por el Gateway; probar el flujo completo contra MySQL con permisos aprobados; decidir el TTL exacto de la cookie CSRF; validar el acceso del cajero con el facilitador. El ejecutor y la migración `003` siguen bloqueados.

Diseño de persistencia, compatibilidad de repositorios, matriz de permisos, generación externa de secretos y plan de pruebas reales: `preparacion-autenticacion/persistencia-rf01/`. La propuesta de intentos está en `preparacion-autenticacion/migraciones/004-intentos-propuesta.sql`, comentada y fuera del ejecutor.

## Entorno y ejecución manual en CMD

Entorno documentado: Node.js 24.18.0 y npm 11.16.0. El usuario comunicó que instaló manualmente Express 5.3.0, Jest 30.5.2, Supertest 7.3.2 y mysql2 3.24.6, actualizó `package-lock.json` y configuró los puertos del entorno. Estos resultados fueron reportados por el usuario; el agente no los volvió a verificar ni leyó `.env`. Las versiones efectivas y la seguridad de dependencias deben revisarse en futuras instalaciones.

El usuario comunicó posteriormente 4 suites y 28 pruebas aprobadas, respuesta 200 de health y 503 de readiness, esperado sin MySQL. Después confirmó 6 suites y 66 pruebas, y más tarde 12 suites y 119 pruebas con 4,108 s, incluida la gestión de sesiones. También informó 18 vulnerabilidades moderadas en dependencias de desarrollo con `npm audit` y cero con `npm audit --omit=dev`. Son resultados reportados, no reejecutados ni verificados por este agente; revisar los avisos y sus versiones y soluciones antes de cambiar dependencias. El resultado de producción no garantiza ausencia de otros riesgos. Anteriormente informó 3 suites y 20 pruebas y funcionamiento de AdminWeb; tampoco se repitieron esas comprobaciones.

Para una futura instalación, el usuario puede ejecutar desde la raíz `Backend` los comandos siguientes. `npm install` solo es necesario para una instalación futura; antes de copiar la configuración, compruebe manualmente si `.env` ya existe y **no lo sobrescriba**.

```cmd
npm install
npm test
npm run dev:gateway
```

Solo si `.env` no existe, créelo manualmente a partir de `.env.example` sin sobrescribir archivos existentes.

En otra ventana CMD, también desde `Backend`:

```cmd
npm run dev:auth
```

Node carga `.env` si existe; las variables del entorno tienen prioridad. `GATEWAY_PORT` y `AUTH_PORT` deben ser enteros entre 1 y 65535, distintos y disponibles. Valores locales predeterminados: 4000 y 4001; ajuste `.env` si hay conflictos. Si ya existe un `.env`, actualice sus puertos manualmente: sus valores prevalecen sobre los predeterminados. No se comprueba automáticamente que sean distintos. Detenga cada proceso con Ctrl+C.

- `http://127.0.0.1:4000/health`: `{"status":"ok","service":"gateway"}`.
- `http://127.0.0.1:4001/health`: `{"status":"ok","service":"autenticacion"}`.

Ambos `/health` devuelven HTTP 200 únicamente indicando que el proceso responde. Autenticación expone además `GET /ready`: 200 `{"status":"ok"}` si la consulta de comprobación termina; 503 `{"status":"unavailable"}` en cualquier fallo, sin detalles internos. El Gateway no cambia. Cualquier ruta o método no implementado responde HTTP 404 `{"error":"Ruta no encontrada"}`. Un error interno manejado devuelve HTTP 500 genérico. Estos ejemplos son locales, sin HTTPS y no aptos para despliegue.

## Configuración MySQL

El usuario informó la instalación de `mysql2` 3.24.6 y actualización del lockfile; no se verificaron en esta revisión. No se ejecutó aquí ninguna conexión real ni migración. El pool se crea solo al consultar readiness, admite hasta cinco conexiones y utiliza un plazo total de cinco segundos; no hay espera en cola del pool. Al terminar el proceso se cierra el pool.

Configure manualmente variables de entorno sin publicar contraseñas ni sobrescribir `.env`: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_TLS` (`true` o `false`) y, con TLS, `DB_TLS_CA` (ruta al archivo CA). Host y puerto predeterminados son `127.0.0.1` y `3307`; contraseña vacía, datos incompletos o usuario root dejan readiness en 503, sin impedir el arranque. El acceso sin TLS solo está permitido con `NODE_ENV=development`, `DB_TLS=false` y host exactamente `localhost`, `127.0.0.1` o `::1`. En cualquier otro entorno se exige TLS, CA y verificación de identidad.

Limitación de seguridad: mysql2 3.24.6 usa `tls.checkServerIdentity` con `verifyIdentity: true` para nombres DNS, pero su código omite la comprobación explícita cuando el host es una IP. Por ello se rechazan IP con TLS y debe usarse un nombre DNS coincidente con el certificado. No se validó un handshake real ni certificados; esto requiere una futura prueba autorizada. Los datos en `.env.example` son ilustrativos, no credenciales. Nunca se almacenan contraseñas en el repositorio.

## Plan de revisión aislada de permisos — no autorizado para ejecución

Esta sección es una propuesta de revisión, no autorización para conectarse, crear cuentas o bases, conceder permisos ni ejecutar migraciones. Prevalecen las advertencias de `preparacion-autenticacion/RUNBOOK.md` y `DECISIONES-RF01.md`: `main()` del ejecutor sigue inhabilitado incondicionalmente; no sortear su barrera ni ejecutar archivos directamente. Aprovisionamiento, ensayo, habilitación futura y migración final requieren decisiones y autorizaciones humanas separadas.

**Inspección comunicada por el usuario, no verificada por este agente:** servicio `MySQL84BasicMarket` en ejecución; MySQL 8.4.13 en `127.0.0.1:3307`, UUID `fd229432-e86e-11f1-a977-0a0027000013`, `CURRENT_USER()` `root@localhost`, `CURRENT_ROLE()` `NONE` y `DATABASE()` `NULL`. En ese momento existían `basicmarket_autenticacion_test` y `basicmarket_ensayo_transacciones_rf01`, que deben conservarse sin cambios; no existían `basicmarket_auth_permisos_aislada` ni `basicmarket_autenticacion`. Esto es una instantánea reportada, no evidencia actual ni autorización; reconfirmar independientemente, con visibilidad administrativa completa, antes de cualquier operación.

### Secuencia propuesta — BORRADOR, NO EJECUTAR

1. **Alcance y controles.** Solo se propone un esquema nuevo `basicmarket_auth_permisos_aislada` y cuentas de ensayo; nunca producción, XAMPP, los esquemas existentes ni la base definitiva. Un esquema separado comparte servidor, administración y recursos y no equivale a una instancia dedicada. El responsable debe acordar aislamiento, exclusión de concurrentes, respaldos, recuperación, protección de evidencia y gestión de incidentes. Antes de conectarse requiere autorización humana específica; identidad esperada, versión exacta, UUID, puerto, host, esquema y cuenta SQL se aprueban por canal independiente, no se infieren de la respuesta de la conexión.

2. **Inspección administrativa previa**, solo con autorización de lectura y root humano; los siguientes comandos son **BORRADOR, NO EJECUTAR**:

   ```sql
   SELECT VERSION(), @@port, @@server_uuid, USER(), CURRENT_USER(), CURRENT_ROLE(), DATABASE();
   SHOW DATABASES;
   SHOW GRANTS;
   SELECT User, Host FROM mysql.user
   WHERE User IN ('bm_auth_migrator_test', 'bm_auth_app_test', 'bm_auth_auditor_test');
   ```

   Revisar todos los hosts devueltos, cuentas anónimas, roles activos, obligatorios y heredados, PROXY y permisos efectivos globales, por esquema, tabla y columna. `SHOW DATABASES` no demuestra ausencia sin visibilidad completa. Se propone únicamente host `'localhost'` para cada cuenta, pero una conexión TCP a `127.0.0.1` puede resultar en otro `CURRENT_USER()` según resolución y cuentas existentes: verificarlo, no inferirlo ni crear comodines. Si aparece alguna identidad candidata en cualquier host, el esquema ya existe, la visibilidad es insuficiente o hay discrepancias, detenerse y pedir decisión; no reutilizar ni limpiar.

3. **Aprovisionamiento por root humano**, solamente tras aprobación separada y verificación anterior. El esquema propuesto es **BORRADOR, NO EJECUTAR**:

   ```sql
   CREATE DATABASE basicmarket_auth_permisos_aislada
     CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;
   ```

   Para las tres cuentas, sin privilegios heredados inesperados, se propone generar las contraseñas por separado con las siguientes sentencias. **BORRADOR, NO EJECUTAR**; requiere revisión y autorización humana específicas, además de verificar previamente la ausencia de las identidades y la selección de host descritas en el paso 2:

   ```sql
   CREATE USER 'bm_auth_migrator_test'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
   CREATE USER 'bm_auth_app_test'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
   CREATE USER 'bm_auth_auditor_test'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
   ```

   Según el [manual oficial MySQL 8.4, Random Password Generation](https://dev.mysql.com/doc/refman/8.4/en/password-management.html#random-password-generation), cada sentencia devuelve la contraseña generada **en claro** en el resultado que muestra el cliente; el registro binario contiene la representación hash, no la contraseña en claro. Esto no garantiza ausencia de otras fugas.

   Antes de cualquier ejecución, un responsable debe revisar y aprobar TLS con verificación de identidad y una sesión de terminal privada, sin scrollback, capturas, redirección ni registros sensibles. Debe confirmar la supresión efectiva del historial del cliente y evaluar general log, auditoría, trazas y demás registros del cliente y servidor; no modificar su configuración en esta tarea ni asumir que los controles eliminan todos los riesgos. Copiar cada resultado directamente a un gestor de secretos privado fuera del repositorio; no compartir la salida por chat ni guardarla en documentación, scripts, argumentos o logs. Evaluar por separado cómo usar las contraseñas fuera del repositorio sin incluir sus valores en archivos del proyecto. **Si no puede garantizarse la privacidad exigida, detenerse.** Tras una eventual creación autorizada, confirmar autenticación, `CURRENT_USER()` y `SHOW GRANTS` de cada identidad; ante identidad distinta, detener.

4. **Permisos por etapa**, por root humano y con aprobación separada; lo siguiente es **BORRADOR, NO EJECUTAR**. El migrador no recibe privilegios globales ni sobre otros esquemas. Antes de `000` y `001` se propone `CREATE` y `REFERENCES` temporales al esquema; una vez creada `versiones_esquema` por `000`, añadir solo los permisos del registro requeridos para control de versiones; una vez creada `roles` por `001`, añadir los requeridos para `002`:

   ```sql
   GRANT CREATE, REFERENCES ON basicmarket_auth_permisos_aislada.* TO 'bm_auth_migrator_test'@'localhost';
   -- Solo después de 000 y verificación de la tabla:
   GRANT SELECT, INSERT, UPDATE ON basicmarket_auth_permisos_aislada.versiones_esquema TO 'bm_auth_migrator_test'@'localhost';
   -- Solo después de 001 y verificación de la tabla:
   GRANT SELECT, INSERT ON basicmarket_auth_permisos_aislada.roles TO 'bm_auth_migrator_test'@'localhost';
   ```

   Revisar que permisos efectivos y visibilidad sean suficientes para la fase y las FK sin ampliar automáticamente. La visibilidad de metadatos del migrador **no está garantizada** por estos grants; un humano administrativo independiente debe inspeccionar exhaustivamente objetos, restricciones y estado. Si el ejecutor exige visibilidad que el mínimo no ofrece, detener y revisar diseño y autorización; no conceder permisos globales. Al finalizar, revocar los grants temporales anteriores y comprobar los efectivos, incluidos roles heredados; no borrar cuentas ni datos automáticamente.

5. **Readiness y auditoría**, sujetos a aprobación separada después de que existan las tablas. `SELECT 1` no consulta tablas y normalmente funciona con `USAGE`, pero seleccionar el esquema configurado requiere algún privilegio sobre él; `USAGE` no lo garantiza. Para el ensayo de readiness se propone únicamente el grant por columna siguiente, verificando conexión, selección de esquema y `SELECT 1`; la aplicación rechaza root y no debe usarse para migrar. El auditor independiente necesitaría acceso de lectura solo a las tablas seleccionadas para versiones, roles y auditoría; puede revelar información sensible, por lo que debe usarse exclusivamente con datos de prueba, acceso controlado y evidencia sin datos personales. **BORRADOR, NO EJECUTAR**:

   ```sql
   GRANT SELECT (codigo) ON basicmarket_auth_permisos_aislada.roles TO 'bm_auth_app_test'@'localhost';
   GRANT SELECT ON basicmarket_auth_permisos_aislada.versiones_esquema TO 'bm_auth_auditor_test'@'localhost';
   GRANT SELECT ON basicmarket_auth_permisos_aislada.roles TO 'bm_auth_auditor_test'@'localhost';
   GRANT SELECT ON basicmarket_auth_permisos_aislada.auditoria_autenticacion TO 'bm_auth_auditor_test'@'localhost';
   ```

   Estos grants no garantizan visibilidad completa de metadatos ni acceso a las demás tablas: la inspección estructural completa corresponde al administrador con visibilidad comprobada. Sin grants de autenticación funcional para app hasta contrato y etapa aprobados; no conceder INSERT directo en usuarios para registro público. La opción A prevé en el futuro una identidad de registro separada con solo `EXECUTE` sobre procedimiento aprobado y DEFINER mínimo; 003 sigue bloqueado. No otorgar ese permiso ahora. Roles de negocio no equivalen a roles SQL.

6. **Guardia y migraciones**, ninguna autorizada ahora. `main()` sigue bloqueado incondicionalmente; las pruebas existentes son simuladas/estáticas, no validan el cliente ni MySQL. Primero solicitar revisión y aprobación explícita separada para una eventual habilitación y ensayo en destino desechable; nunca saltar ni modificar la barrera como atajo. Con cliente exacto y entorno seguro aprobados, ensayar fallo de guardia con UUID, puerto e identidad incorrectos y un centinela inocuo que demuestre que ninguna sentencia posterior se ejecuta. Validar además identidad, certificado, CA y TLS `VERIFY_IDENTITY`, incluso en loopback: la excepción local sin TLS del pool no autoriza rebajar al migrador. Cada lote debe usar una sola conexión y sesión mysql, `--skip-force`, `--skip-reconnect`, sin `SOURCE` ni continuación tras fallo. Un resultado inesperado bloquea toda migración.

   Solo después de validación satisfactoria y autorizaciones separadas para cada etapa, revisar hashes y condiciones de `RUNBOOK.md`: `000` crea el registro; `001` crea diez tablas de dominio; `002` inserta cuatro roles y no lleva por sí sola barrera. Una migración por lote, misma sesión para guardia y operación, destino y privilegios contrastados, estado previo apropiado y ventana exclusiva. Verificar tras cada etapa definiciones, índices, FK, CHECK, versiones y estado, no solo conteos; `001` requiere revisión humana antes de marcarse aplicada y `002` exige roles vacíos. No ejecutar 003 ni migración final. DDL puede confirmar implícitamente y dejar estado parcial: ante error, desconexión, centinela ejecutado o resultado incierto detener, preservar evidencia y pedir decisión; no reintentar, borrar ni reparar automáticamente.

7. **Cierre futuro.** Auditor independiente revisa privilegios efectivos, resultados positivos y negativos adaptados a opción A, estados y ausencia de fixtures con visibilidad suficiente; no usar scripts históricos incompatibles. Verificar revocación del migrador y custodiar evidencia sin secretos. Esto no autoriza registro funcional ni producción. Todos los comandos anteriores son únicamente propuestas; ninguna conexión, cuenta, grant o migración se ha ejecutado en esta revisión.

## Prueba aislada de conectividad y permisos — DISEÑO, NO EJECUTAR

Esta propuesta simplificada es independiente del plan de migraciones anterior. **Toda sentencia y comando de esta sección es BORRADOR: NO EJECUTAR sin autorización humana expresa y específica.** No se han creado objetos ni conectado a MySQL para esta documentación. Usar únicamente desarrollo local, MySQL en loopback `127.0.0.1:3307`, nunca producción; la excepción local sin TLS no autoriza desactivar TLS en otros entornos. El responsable debe verificar la identidad del servidor por canal independiente y detenerse ante cualquier discrepancia.

1. **Inspección administrativa previa**, con visibilidad completa; no modificar objetos existentes. Confirmar versión, puerto, UUID e identidad contra los valores esperados, y ausencia tanto del esquema como de la cuenta en **todos** los hosts. Examinar también cuentas anónimas, roles y privilegios efectivos que puedan afectar la selección de identidad. Si hay coincidencias, visibilidad insuficiente o dudas, detenerse; no reutilizar, sobrescribir ni borrar.

   ```sql
   -- BORRADOR, NO EJECUTAR
   SELECT VERSION(), @@port, @@server_uuid, CURRENT_USER();
   SELECT SCHEMA_NAME FROM information_schema.SCHEMATA
     WHERE SCHEMA_NAME = 'basicmarket_auth_permisos_aislada';
   SELECT User, Host FROM mysql.user
     WHERE User = 'bm_auth_app_test' OR User = '';
   ```

2. **Aprovisionamiento futuro por administrador**, solo con autorización específica posterior e inspección satisfactoria. La tabla es **persistente**, no temporal, y contiene exclusivamente una fila sintética. No usar `IF NOT EXISTS` ni reemplazar objetos o cuentas; cualquier error detiene el procedimiento.

   ```sql
   -- BORRADOR, NO EJECUTAR
   CREATE DATABASE basicmarket_auth_permisos_aislada
     CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;
   CREATE TABLE basicmarket_auth_permisos_aislada.prueba_conectividad_rf01 (
     id INT PRIMARY KEY,
     valor VARCHAR(32) NOT NULL
   ) ENGINE=InnoDB;
   INSERT INTO basicmarket_auth_permisos_aislada.prueba_conectividad_rf01 (id, valor)
     VALUES (1, 'sintetico');
   CREATE USER 'bm_auth_app_test'@'localhost' IDENTIFIED BY RANDOM PASSWORD;
   GRANT SELECT ON basicmarket_auth_permisos_aislada.prueba_conectividad_rf01
     TO 'bm_auth_app_test'@'localhost';
   SHOW GRANTS FOR 'bm_auth_app_test'@'localhost';
   ```

   `CREATE USER` muestra la contraseña generada **en claro**. Antes de ejecutarlo, preparar una terminal privada y revisar historial, capturas, redirecciones y registros del cliente y servidor; si no se puede proteger la salida, detenerse. Custodiar el secreto en un gestor privado, nunca en chat, archivo versionado, argumentos, documentación ni logs. Revisar `SHOW GRANTS` y permisos efectivos, incluidos roles, para confirmar que no haya privilegios adicionales; no ampliarlos para hacer pasar la prueba.

3. **Verificación manual futura**, con autorización: conectarse por TCP usando el cliente MySQL y `-p` para introducir la contraseña de forma interactiva, sin incluirla en el comando. No consultar tablas de esquemas ajenos ni ejecutar pruebas contra ellos.

   ```cmd
   rem BORRADOR, NO EJECUTAR
   mysql --protocol=TCP -h 127.0.0.1 -P 3307 -u bm_auth_app_test -p basicmarket_auth_permisos_aislada
   ```

   ```sql
   -- BORRADOR, NO EJECUTAR: en esa misma sesión
   SELECT CURRENT_USER(), DATABASE(), VERSION(), @@port;
   SELECT id, valor FROM basicmarket_auth_permisos_aislada.prueba_conectividad_rf01;
   START TRANSACTION;
   INSERT INTO basicmarket_auth_permisos_aislada.prueba_conectividad_rf01 (id, valor)
     VALUES (2, 'ensayo');
   ROLLBACK;
   ```

   Confirmar `CURRENT_USER()` exactamente `bm_auth_app_test@localhost`, esquema, servidor y la única fila sintética antes de probar escritura; la resolución TCP no garantiza esa identidad. La prueba negativa espera error MySQL **1142** de permiso en el `INSERT`; otro error es inconcluso. Ejecutar `ROLLBACK` siempre en la misma sesión aunque falle o tenga éxito el `INSERT`; si tiene éxito inesperadamente, hacer rollback inmediatamente y detenerse: hay un problema de permisos. No usar `COMMIT`, reconexión automática ni ejecución por lotes que omita el rollback tras un error. Si la sesión se pierde o no se puede confirmar el rollback, detenerse y pedir revisión humana sin reparar automáticamente.

4. **Configuración y comprobación futuras**: el usuario configura manualmente su entorno privado sin leerlo ni compartirlo aquí; si `.env` existe, no sobrescribirlo. Valores previstos: `DB_HOST=127.0.0.1`, `DB_PORT=3307`, `DB_NAME=basicmarket_auth_permisos_aislada`, `DB_USER=bm_auth_app_test`, `DB_TLS=false`, `NODE_ENV=development`; `DB_PASSWORD` se introduce manualmente en privado, sin publicar su valor. Las variables ya presentes en el entorno tienen prioridad sobre `.env`. Tras configurar y, si corresponde, reiniciar ordenadamente autenticación para cargar la configuración, verificar `http://127.0.0.1:4001/health` y `http://127.0.0.1:4001/ready`: ambos deben responder 200. Si `/ready` responde 503, detenerse y solicitar diagnóstico sin compartir secretos. `/ready` usa `SELECT 1`: comprueba conexión SQL, **no** demuestra el `SELECT` sobre la tabla; la consulta SQL directa anterior verifica ese grant. `/health` solo indica que el proceso responde.

La tabla persistente deja el esquema **no vacío**: no ejecutar allí las migraciones `000`, `001` ni `002`. Esta prueba no sustituye migraciones ni habilita el ejecutor o `003`. No limpiar automáticamente, renombrar el esquema preparado ni borrar datos: para continuar, solicitar decisión humana sobre una base aparte y su aprobación, o un plan explícito de limpieza autorizado. Tras cualquier ejecución humana autorizada, solicitar resultados de identidad, versión/puerto, grants, lectura, error de inserción y códigos HTTP, **sin contraseñas ni salida sensible**.

## Resultado comunicado y plan simplificado de login

**Resultados reportados por el usuario, no verificados por este agente:** MySQL 8.4.13 en el puerto 3307; esquema `basicmarket_auth_permisos_aislada` y usuario `bm_auth_app_test` con `SELECT` sobre `prueba_conectividad_rf01`. Los permisos fueron confirmados verbalmente. El error 1045 se resolvió regenerando la contraseña; `.env` quedó configurado. Se reportó conexión real mediante mysql2 y respuestas HTTP 200 de `/health` y `/ready`. No se leyó `.env` ni se ejecutó ninguna conexión para esta actualización.

El esquema aislado contiene únicamente la tabla de prueba, según lo comunicado; la base definitiva aún no ha sido creada. `/ready` comprueba conectividad mediante `SELECT 1`, no demuestra permisos sobre tablas ni autoriza operaciones. No asumir que la cuenta de readiness tiene permisos para login ni ampliarlos sin aprobación.

**Plan histórico previo a esta fase:**

1. La ruta `POST /api/auth/login` y su enrutamiento desde el Gateway están implementados en modo fail-closed: el servicio real no autentica y responde 503 a entradas válidas. El contrato definitivo de sesión y la autorización por rol quedan pendientes; el acceso web del cajero continúa pendiente de validación con el facilitador.
2. Revisar las dependencias necesarias: bcrypt para contraseñas, JWT para sesiones y mysql2 para acceso a datos; no implica instalación ni disponibilidad verificada. Definir el uso de las tablas de roles, usuarios y credenciales existentes en el diseño; sesiones y refresh tokens se abordarán por fase y según decisión explícita.
3. Para la base definitiva, acordar y aprobar por separado el esquema y los privilegios mínimos: `SELECT` limitado a las columnas exactas que requiera el contrato y, si se aprueba persistir sesiones, inserción únicamente en la tabla de sesiones necesaria. Los nombres exactos de columnas y permisos efectivos quedan pendientes de revisión; no concederlos por anticipado.
4. Solo tras aprobar contrato, base y permisos, implementar y probar con Jest/Supertest credenciales válidas e inválidas, roles insuficientes y fallos de base. No reutilizar el esquema aislado como base definitiva ni ejecutar allí migraciones.

El login real sigue bloqueado. El procedimiento `003` y el ejecutor permanecen bloqueados; este plan no autoriza habilitarlos, ejecutar migraciones ni modificar bases o permisos.

## Organización y límites

`gateway/` y `autenticacion/` contienen cada aplicación y su arranque. `routes/`, `controllers/`, `config/` y `middleware/` agrupan las responsabilidades compartidas ya utilizadas; `tests/` contiene Jest/Supertest. `autenticacion/repositories/` contiene el pool; `autenticacion/services/` queda reservado para lógica futura. Las carpetas previas `preparacion-autenticacion/` y `pruebas-rf-01/` permanecen intactas.

La implementación funcional RF-01 y la persistencia siguen pendientes. El procedimiento 003 es un borrador bloqueado: aún no se ha resuelto la comprobación fiable de ausencia de transacción previa; no está autorizado ejecutarlo. El usuario informó MySQL 8.4.13 en `127.0.0.1:3307`, pero esta fase no lo consulta ni valida. No ejecutar migraciones ni conectar sin autorización. El contrato de sesión definitiva sigue pendiente; la única ruta nueva es el login limitado descrito arriba.
