# Servicios de autenticación

Lógica de aplicación de autenticación, sin conexiones propias ni lectura de `.env`.

- `login.js`: validación del contrato, comparación bcrypt siempre ejecutada (hash nulo si el usuario no existe) y control de intentos opcional. El adaptador real sigue bloqueado en 503.
- `password-verifier.js`: bcrypt real con hash dummy inyectado y límite de 72 bytes.
- `access-token.js`: JWT HS256 de 15 minutos con `iss`, `aud`, `sub` y `sid`.
- `session-manager.js`: `issue`, `renew`, `revoke`/`logout`, `check`/`authorize`. Valida sesión, usuario y rol en cada petición; fail-closed.
- `attempts.js`: 5 fallos por correo y 30 por IP cada 15 minutos; store inyectado y rechazo si falta.
- `security-ports.js`: puertos que rechazan toda operación cuando no hay dependencias aprobadas.
- `isolated-auth-composition.js`: ensambla dependencias inyectadas sin conectarse y solo devuelve la barrera incondicionalmente cerrada; no demuestra seguridad de un driver ni está conectado a la app.

Todo está probado con Jest y dobles; no hay persistencia real, sesiones activas ni tokens emitidos fuera de pruebas.
