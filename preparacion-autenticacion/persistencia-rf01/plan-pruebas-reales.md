# Plan de pruebas reales en MySQL aislado — NO EJECUTAR

Requiere autorización humana específica. No se ejecutó SQL ni se creó ninguna base.
MySQL 8.4.13 en `127.0.0.1:3307`; nunca `root` desde el backend.

## Precondiciones

1. Autorización escrita para crear un esquema aislado nuevo (por ejemplo
   `basicmarket_auth_sesiones_aislada`), sin tocar `basicmarket_autenticacion_test`,
   `basicmarket_ensayo_transacciones_rf01` ni la futura base definitiva.
2. Inspección independiente: versión, puerto, UUID, identidades existentes y ausencia
   del esquema y de las cuentas en todos los hosts.
3. Aprobación de la migración `004` y de la matriz de permisos.
4. Secretos generados fuera del repositorio (ver `secretos.md`); nunca en el chat.
5. Datos exclusivamente sintéticos; sin correos, IP ni personas reales.
6. Ventana sin otros procesos usando el servidor; respaldo y recuperación acordados.

## Preparación

- Crear el esquema con `utf8mb4` / `utf8mb4_0900_bin`.
- Aplicar `000`, `001` y `002` con el procedimiento aprobado (no con `main()` sin
  habilitación); después, la migración de intentos aprobada.
- Crear identidades separadas: app, migrador, auditor y mantenimiento; permisos según
  `matriz-permisos.md`, verificados con `SHOW GRANTS` y `COLUMN_PRIVILEGES`.
- Insertar un administrador y un cajero sintéticos con hashes bcrypt de coste 12 y
  correos verificados; un usuario deshabilitado, uno sin verificar y uno con rol
  `cliente` para casos negativos.
- Cargar la clave JWT, el hash dummy y la clave HMAC solo por entorno privado.

## Casos

| ID | Caso | Resultado esperado |
|---|---|---|
| PS-01 | Login administrador válido | Sesión creada; access 15 min; refresh de un solo uso; cookies correctas |
| PS-02 | Login cajero válido | Igual, rol `cajero` |
| PS-03 | Contraseña incorrecta | 401 genérico; intento registrado; sin sesión |
| PS-04 | Usuario inexistente | 401 genérico; mismo coste bcrypt; intento por correo |
| PS-05 | Deshabilitado / no verificado / rol cliente | 401 genérico; sin sesión |
| PS-06 | 6.º intento por correo en 15 min | Bloqueo; sin bcrypt; sin sesión |
| PS-07 | 31.er intento por IP en 15 min | Bloqueo; sin bcrypt; sin sesión |
| PS-08 | Ventana móvil de 15 min | Solo expiran los fallos individuales más antiguos; límite sigue según restantes |
| PS-09 | Renovación válida | Nuevo access y nuevo refresh; el anterior queda inutilizable |
| PS-10 | Renovación concurrente (2 hilos, mismo token) | Como máximo una consume; la reutilización detectada revoca toda la sesión y sus renovaciones, incluso cualquier token ya entregado deja de autorizar |
| PS-11 | Reutilización del refresh | Sesión y renovaciones revocadas; rechazo genérico |
| PS-12 | Revocación inmediata (logout) | El access deja de autorizar en la siguiente petición |
| PS-13 | Expiración de access a los 15 min | Rechazo; renovación válida si la sesión sigue vigente |
| PS-14 | Sesión a las 8 h | Rechazo; no se puede renovar más allá del máximo |
| PS-15 | Usuario deshabilitado o rol cambiado tras el login | `check` rechaza en la siguiente petición |
| PS-16 | Permisos: `SELECT` permitido por columna | Lectura correcta |
| PS-17 | Permisos: `INSERT`/`UPDATE` no concedidos | Error 1142; sin cambios |
| PS-18 | Permisos: `DELETE` y DDL desde la app | Denegación por privilegio correspondiente; sin cambios |
| PS-19 | Carga concurrente de logins (medir CPU y latencia) | Sin agotar pool; límites respetados; tiempos registrados |
| PS-20 | Fallo de MySQL durante login/renovación | 503 genérico; sin sesión parcial ni token |

## Ampliación: diseño futuro, no ejecutado

| ID | Caso y resultado esperado |
|---|---|
| PS-21 | Ventana móvil en ambos extremos y fallos escalonados: nunca reiniciar todos por cambio de ventana. |
| PS-22 | Solicitudes concurrentes por mismo correo y distintas IP, y viceversa: reservas más fallos no exceden 5/30. |
| PS-23 | Caída, reserva vencida y respuesta bcrypt tardía: recuperación libera capacidad; confirmación tardía jamás crea sesión. |
| PS-24 | Rotación HMAC con instancias solapadas: ambas versiones coordinadas; límite no se reinicia ni se duplican registros. Instancia sin clave antigua falla cerrada. |
| PS-25 | JWT: `kid` conocido/desconocido, algoritmo inválido, transición 15 min más tolerancia y rechazo inmediato de clave comprometida. |
| PS-26 | CSRF inicial firmado y CSRF de sesión: ausencia, alteración, intercambio entre sesiones, expiración, rotación y límite de 8 h se rechazan cuando corresponda. |
| PS-27 | Gateway: `Set-Cookie` separado, atributos intactos, cookies permitidas, Origin inválido/ausente y CORS estricto. |
| PS-28 | Intento de reactivar sesión revocada o renovación consumida con credenciales de app y mantenimiento: denegado; estado irreversible. |
| PS-29 | Purga: filas activas y con menos de 24 h tras vigencia permanecen; expiradas elegibles se purgan solo por rutina; DELETE directo denegado. |
| PS-30 | `correo_verificado_en` futuro y zonas horarias distintas: login, refresh y me rechazan; UTC coherente. |
| PS-31 | Fallos, deadlocks y commit incierto en reservas y rotación: sin éxito parcial; reconciliación segura y sin reintento ciego. |
| PS-32 | Store, clave, versión, IP confiable o configuración JWT/CSRF incompletos: no se habilita ni concede acceso. |
| PS-33 | `X-Forwarded-For` manipulado, proxy no confiable, cadena múltiple malformada: no permite evadir límites. |
| PS-34 | Control de limpieza frente a nuevas reservas y rotación, concurrencia de revocación y renovación: sin reactivación ni borrado de datos vigentes. |
| PS-35 | Auditoría: inserción permitida; UPDATE/DELETE denegados; fallos sensibles no dejan estado sin política de auditoría aprobada. |
| PS-36 | Límites con bcrypt coste 12 concurrente: medir carga, latencia, saturación y proteger disponibilidad sin filtrar identidades. |

## Registro y limpieza

- Guardar evidencia sin secretos, sin hashes completos y sin datos personales.
- Anotar tiempos, versiones, identidades y resultado por caso.
- No borrar esquemas, cuentas ni tablas sin autorización; si se aprueba limpieza,
  hacerla con identidad administrativa y verificarla después.
- Ante resultado inesperado: detenerse, no ampliar permisos y pedir revisión.

## Fuera de alcance

Registro público, recuperación de contraseña, correo real, RF-02, despliegue y
pruebas con datos reales.
