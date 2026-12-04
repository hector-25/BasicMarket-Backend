# Persistencia RF-01 — diseño, NO EJECUTAR

Usuario confirmó 12 suites/119 pruebas (4,108 s), bcrypt coste 12: generación
311,489 ms y verificación promedio 331,037 ms; conservar coste 12 y medir carga
concurrente. Son mediciones comunicadas, no repetidas. No SQL ni secretos generados.

## Esquema y compatibilidad

Se conservan `000`–`002` y las diez tablas de `001`; `003` y ejecutor bloqueados.
`users.js` consulta columnas existentes de `usuarios`, `roles`, `credenciales`;
`sessions.js` utiliza columnas existentes de `sesiones` y `renovaciones_sesion`
(BINARY(16), hash BINARY(32), DATETIME(6)). Compatibilidad estática no demuestra
correctitud transaccional, privilegios ni zona horaria. `auditoria_autenticacion`
es el nombre real. `004` propone dos tablas adicionales de intentos, no existentes;
no sustituye el esquema original ni es una migración ejecutable.

Brechas actuales: `createLogin` permite omitir intentos y IP; check/record separados
no impiden carreras; el store en memoria no coordina instancias. `users.js` considera
verificada una fecha futura. `sessions.js` utiliza UPDATE directo, consume y emite
renovación en transacciones separadas; no garantiza rotación completa atómica.
El JWT actual no tiene `kid`, CSRF no está vinculado a sesión, y Gateway descarta
cookies y transforma cualquier 200 en 503. Nada de esto se corrige en código ahora.

## Intentos e integración propuesta

Antes de bcrypt, reserva atómica obligatoria para correo normalizado e IP canónica
confiable, según `../migraciones/004-intentos-propuesta.sql`: ventana móvil 15 min,
5 y 30 fallos/reservas respectivamente, dos reservas coordinadas, expiración y
confirmación condicionada; TTL inicial aprobado: 30 segundos. No emitir sesión sin confirmar éxito en plazo. Si falta
store, HMAC, IP confiable, reloj o coordinación, negar; no aceptar IP suministrada
por cliente. La ruta real no puede habilitarse usando `attempts` opcional actual.
Todo horario es UTC: fijar y verificar zona de conexión MySQL, convertir DATETIME(6)
de forma explícita, usar reloj autoritativo coherente y tolerancia aprobada. Rechazar
correo_verificado_en nulo o futuro antes de autorizar, incluso al renovar y consultar.

## Contrato propuesto, no implementado

| Ruta vía Gateway | Propósito y seguridad |
|---|---|
| `GET /api/auth/csrf` | Prelogin: emitir cookie host-only y desafío CSRF firmado de vida limitada, con nonce aleatorio, propósito y expiración; sin sesión ni caché. |
| `POST /api/auth/login` | Origen permitido y CSRF prelogin firmado; reservas, bcrypt y creación atómica de sesión, sin enumeración. |
| `POST /api/auth/refresh` | Origen y CSRF de sesión; consumir refresh y crear sucesor atómicamente; actualizar cookies y CSRF. |
| `POST /api/auth/logout` | Origen y CSRF de sesión; confirmar revocación antes de limpiar cookies y responder. |
| `GET /api/auth/me` | Validar JWT y consultar sesión, usuario y rol actuales; no mutar estado. |

Tras login, token CSRF firmado con clave independiente: versión, nonce aleatorio,
identificador de sesión y vencimiento, con comprobación de firma y comparación
constante del valor de cookie con header. Consultar estado real de sesión; caducar
como máximo al vencer la sesión absoluta de 8 h. Renovar CSRF con refresh, proteger
contra sustitución entre sesiones, borrar en logout. Prelogin y sesión tienen
propósitos criptográficos distintos. TTL aprobado: previo 15 minutos y autenticado
hasta la expiración de la sesión; definir formato y política de rotación;
limitar origen/CORS y `SameSite` son defensas adicionales, no sustituyen firma.
Cookies de autenticación host-only HttpOnly, Secure en producción, SameSite adecuado;
CSRF legible, no HttpOnly. No registrar cookies ni tokens; respuestas `no-store`.

Gateway solo reenvía cookies y cabeceras permitidas a Auth verificado; `Set-Cookie`
se transmite como cabeceras separadas, sin concatenar. Validar Origin exacto en
solicitudes mutantes y rechazar ausente o no permitido según contrato aprobado;
definir bootstrap y clientes no navegador antes de activar. Ignorar cabeceras de IP
entrantes salvo proxy explícitamente confiable y cadena validada; sin proxy usar
dirección del socket. La configuración de proxy/orígenes debe ser explícita y fallar
cerrada. Transportes internos, CSRF, autenticación y propagación requieren revisión.

Ver `matriz-permisos.md`, `secretos.md` y `plan-pruebas-reales.md`. Rutinas DEFINER,
esquema adicional, rotación coordinada y cambios del Gateway son propuestas de diseño
que requieren aprobación específica; no están implementados. Login sigue cerrado.

La propuesta consolidada con parámetros aprobados, orden de implementación, criterios
de aceptación y aplicación independiente de 004 está en `propuesta-definitiva.md`.
El contrato actualizado de transacciones propiedad de Node y el bloqueo de privilegios
se encuentran en `contrato-transacciones-opcion-b.md`.
