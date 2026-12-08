# Registro RF-01: cierre de la etapa 4.2

El registro de clientes sin verificación previa está integrado y fue **validado
localmente como MVP funcional** por el propietario. El inicio, la renovación y
la consulta admiten clientes habilitados no verificados únicamente con el mismo
flag; el personal conserva su política de verificación. La plantilla de
configuración mantiene el flag apagado por defecto; el entorno local lo habilitó
para la validación. No se declara preparación para producción.

Contrato autorizado: `POST /api/auth/register` por Gateway, cuerpo exacto
`{nombre, apellido, correo, telefono, contrasena}`. El servidor asigna el rol
cliente y rechaza campos adicionales. La confirmación de contraseña se comprueba
solo en la interfaz. La respuesta debe ser genérica para evitar enumeración.

El límite candidato es global: 30 solicitudes por 15 minutos, incluyendo entradas
inválidas, duplicados y altas exitosas. No usa cabeceras ni atribuye IP al cliente.
Emplea una clave HMAC de dominio separado y una fila de coordinación MySQL
distinta de las usadas por login, bloqueada transaccionalmente. Se contabiliza
antes de validar y antes de bcrypt; un fallo del coordinador responde 503. El
límite compartido puede impedir registros legítimos bajo abuso. Todas las
instancias deben compartir base y `AUTH_ATTEMPTS_KEY`; cambiarla reinicia la
ventana de registro. El flujo básico fue validado localmente; la limpieza y el
comportamiento bajo concurrencia y límites siguen pendientes de prueba real.

El esquema declara una clave única sobre `correo_normalizado`, y
`base-datos-mvp/03-permisos.sql` contiene los permisos de alta con identidad
independiente y el trigger de solo cliente. Fueron aplicados y verificados
localmente por el propietario. El alta, credencial y auditoría se confirman en
una transacción; las carreras de correo duplicado y los resultados inciertos
deben tratarse sin revelar la existencia del usuario. Cualquier otro entorno
requiere revisión, respaldo y autorización.

`createUnverifiedClient` inserta usuario, credencial y auditoría en una transacción,
sin código ni envío de correo. Requiere unicidad de correo y triggers instalados
y comprobados. El flag `AUTH_REGISTRO_CLIENTE_CANDIDATO=true` solo tiene efecto
en desarrollo con modo loopback y `AUTH_RF01_ENABLED=true`, identidad de registro
separada y gestor transaccional; apagado o ausente conserva el comportamiento
anterior. Apagarlo también impide nuevas sesiones y renovaciones de clientes no
verificados y hace que sus sesiones existentes dejen de autorizarse. El entorno
local fue habilitado con autorización; otros entornos requieren aprobación,
respaldo y verificación manual de esquema, permisos y pruebas integradas.

Contrato Gateway: `POST /api/auth/register` devuelve 201
`{"mensaje":"Registro recibido. Puedes intentar iniciar sesión."}` tanto para
alta como para correo duplicado, sin sesión ni cookies; 400
`{"error":"Datos inválidos"}` por entrada inválida; 429
`{"error":"Demasiadas solicitudes"}` por límite global; 503
`{"error":"Servicio no disponible"}` si está cerrado o falla una dependencia.
Un commit incierto responde 503 y puede haber creado la cuenta: el usuario puede
intentar iniciar sesión; no se asegura que el alta haya sido revertida.

Permisos mínimos aplicados y verificados localmente:
la identidad de registro tiene SELECT `roles(id,codigo)`, INSERT de las
columnas utilizadas de `usuarios`, `credenciales` y `auditoria_autenticacion`,
sin permisos de actualización ni borrado. La etapa 4.2 no usa las tablas de
verificación desde `bm_auth_registro`; si se implementa verificación futura,
sus permisos deben revisarse y concederse por separado. La identidad de Auth
conserva los permisos de SELECT/INSERT y bloqueo de
`intentos_autenticacion` y SELECT/INSERT/UPDATE de `intentos_coordinacion`.
En otros entornos deben verificarse los privilegios exactos que MySQL exige
para `FOR UPDATE`, los triggers y la ausencia de privilegios heredados. No
aplicar concesiones automáticamente.

## Activación local confirmada

El propietario ejecutó el respaldo y el procedimiento de
`Backend/base-datos-mvp/COMANDOS-CMD.md`, sección 7, y habilitó localmente
`AUTH_REGISTRO_CLIENTE_CANDIDATO=true`. El acceso «Crear cuenta» quedó visible
en Flutter. No se registran credenciales, secretos ni datos personales en este
documento. Para otros entornos, el procedimiento sigue siendo manual y requiere
revisión y autorización; no se declara preparación para producción.

## Estado de validación

Confirmado por el propietario en el entorno local:

- Respaldo MySQL generado correctamente.
- Identidad `bm_auth_registro` creada con permisos mínimos.
- Trigger bloquea la creación de administradores desde el registro público.
- Alta por API Gateway: HTTP 201.
- Inicio de sesión de cliente habilitado sin correo verificado: HTTP 200.
- Contraseña almacenada con bcrypt coste 12.
- Auditoría de registro e inicio de sesión exitosa.
- Seis usuarios almacenados y ningún correo duplicado.
- `flutter analyze` sin incidencias y siete pruebas funcionales en Android
  aprobadas.

Pruebas automatizadas previas, no repetidas en este cierre: 13 suites y 139
pruebas de Backend con dobles; 114 pruebas Flutter.

Pendiente antes de considerar producción: pruebas reales de renovación de
sesión, concurrencia, solicitudes duplicadas mediante API y límites de registro,
además de la preparación de despliegue. La verificación de correo sigue como
requisito futuro.
