# Custodia y rotación — diseño, sin generar secretos

Producción: gestor externo con acceso mínimo, auditoría y transporte seguro.
Desarrollo: `.env` privado fuera de Git, acceso restringido; nunca leerlo ni
mostrarlo en evidencia. No pasar valores por argumentos, logs, chat ni capturas.
Generación futura en gestor seguro: CSPRNG para claves independientes de al menos
32 bytes aleatorios (JWT, HMAC de intentos y CSRF); dummy bcrypt de coste 12
generado con entrada sintética aleatoria. Nunca reutilizar claves entre propósitos
ni entornos. El coste real de todos los hashes debe coincidir con el dummy; si hay
costes mixtos queda pendiente una estrategia medible que no filtre identidad.

## Validación de arranque propuesta

Decodificar Base64URL canónico sin padding: rechazar caracteres inválidos y
codificaciones no canónicas mediante decodificación y recodificación idéntica;
exigir al menos 32 bytes decodificados, sin asumir que longitud implica entropía.
Validar identificadores `kid` y versiones únicos, no vacíos, acotados, asociados
a claves habilitadas; rechazar duplicados, vacíos, desalineación entre instancias,
configuración ausente o inválida. Dummy bcrypt completo de 60 caracteres y coste
12; no registrar el valor. Todas las claves activas deben estar disponibles antes
de servir solicitudes: ante error, falla cerrada.

## JWT: rotación propuesta, no implementada

Emisor firma solo con HS256 y `kid` activo de configuración confiable. Verificador
selecciona exclusivamente de un mapa local permitido por `kid`, rechaza ausentes,
desconocidos, algoritmo distinto y cabeceras externas (`jku`/`jwk`); valida firma,
emisor, audiencia, `iat`, `exp` y máximo 15 min. En rotación normal publicar la
nueva clave en todos los verificadores antes de firmar con ella; conservar la vieja
para verificación durante 15 min desde el último JWT firmado más 30 segundos de
tolerancia de reloj. La tolerancia no extiende el máximo absoluto de sesión de 8 h.
Retirar inmediatamente una clave comprometida incluso si invalida tokens;
propagar revocación, rechazar su `kid`, gestionar sesiones e incidentes. El código
actual no soporta `kid` ni rotación: sigue bloqueado para uso real.

## HMAC de intentos y CSRF

HMAC de intentos versionado y separado de JWT/CSRF. Durante rotación, todas las
instancias deben coordinar y consultar todas las versiones activas sin reiniciar
límites; ver `004-intentos-propuesta.sql`. Una clave comprometida exige bloquear
si no puede preservarse el conteo seguro. Clave CSRF independiente y versionada;
definir despliegue y transición sin invalidar inesperadamente sesiones salvo
compromiso. Duración exacta de tolerancia de reloj, custodia, revocación y
recuperación quedan pendientes de revisión. No se implementa configuración nueva.
