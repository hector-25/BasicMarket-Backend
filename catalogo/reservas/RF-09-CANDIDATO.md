# RF-09: núcleo aislado, no operativo

`server.js` monta las rutas candidatas únicamente cuando
`CATALOGO_VENTA_PRESENCIAL_CANDIDATA=true`; por defecto responden 503. No crea
reservas ni implementa liberación. La composición conecta el cliente de Pagos
por Gateway con HMAC de Catálogo y recibe HMAC de Pedidos.
`GET /api/catalogo/interno/ventas-presenciales/:clave` es la consulta candidata
HMAC de Pedidos; el Gateway la reenvía desde
`GET /api/interno/catalogo/ventas-presenciales/:clave` con token de servicio. Devuelve
`{reserva:{id,estado,protegida}}`, o 503 si no se pueden verificar los
marcadores. Un 404 aislado no demuestra que una operación no ocurrió.
`008_guardia_venta_presencial_candidata.sql` es una migración
aditiva no ejecutada; `venta-presencial-mysql.js` es un adaptador candidato
aislado que reutiliza la guardia histórica; no ha sido probado con MySQL real.
No usar en producción.

El puerto transaccional candidato exige `transaction(fn)` y, dentro de la
transacción, `lockReserva(id)`, `vigente(id)`, `insertarProteccion(id, actorId)`
y `consumir(reserva, actorId)`. `lockReserva` debe bloquear la fila compartida
con todas las rutas y limpieza; devuelve `{id,motivo,estado,protegida,resultado}`.
`vigente` usa reloj de BD tras el bloqueo; la protección debe ser irreversible,
durable y respetada también por las rutas históricas y la limpieza. `consumir`
debe bloquear producto e inventario por ID ordenado, verificar cantidades y
persistir estado, movimiento y auditoría atómicamente. Rollback y commit incierto
requieren descarte seguro de conexión y reconciliación; el doble de pruebas no
demuestra esas garantías.

`pagos-client.js` prepara la consulta GET por Gateway con token HMAC de Catálogo,
sin aceptar evidencia del solicitante. Espera `{clave,reservaId,estado,irreversible}`;
el núcleo exige `estado:"pagado"` e `irreversible:true`. El cliente no está
conectado a producción. El Gateway y Pagos deben implementar el contrato acordado.
Cualquier timeout, ausencia o respuesta incompatible impide consumir.

La creación existente `POST /api/catalogo/interno/reservas` acepta UUID, actor,
`motivo:"venta_presencial"`, `metodo:"efectivo"` e items; usa claim y captura
precios del servidor. `GET /api/catalogo/interno/reservas/:id` consulta el estado.
Estas respuestas históricas expresan `precio` decimal por línea, no el contrato
RF-09 con `precioUnitarioCentavos` y `totalCentavos`; la conversión y verificación
exactas siguen pendientes de integración, no debe suponerse que ya se devuelven.

Faltan revisión de la migración y permisos mínimos, y pruebas reales de concurrencia y carreras
con las rutas antiguas. La migración candidata añade un trigger persistente contra
liberación y consumo sin evidencia para reservas marcadas; su comportamiento y
privilegios efectivos aún no se han verificado en MySQL real. Una reserva antes
de marcarse y la coexistencia con instancias antiguas requieren revisión antes de
conectar el adaptador o activar cualquier flag.
No habilitar ni interpretar este núcleo como una venta,
confirmación de pago o una operación recuperable en MySQL.

La 008 candidata también bloquea cambios de identidad y transiciones históricas
distintas de reservada a liberada o consumida para reservas presenciales. La
guardia persiste con el flag apagado, pero su definición y privilegios efectivos
deben verificarse en MySQL real. La limpieza excluye ambos marcadores antes del
límite y los relee con bloqueo tras bloquear la reserva; el trigger sigue siendo
la última barrera. Los dobles no prueban aislamiento, plan de consulta, avance ni
carreras en MySQL real; no habilitar limpieza hasta dicha verificación y
reconciliación de pagos. La evidencia y los importes autoritativos completos
requieren validación de integración adicional.

**Compatibilidad RF-03 con la migración 008 pendiente:** `mysql-store.lockExpired`
distingue dos estados mediante `information_schema`: ambos objetos de 008
presentes, o ambos ausentes. Si la vista y la tabla `reservas_venta_presencial_guardia`
existen, exige también el trigger y aplica ambas guardias. Si ambas faltan,
solo continúa cuando `reservas_stock` no contiene ninguna reserva con
`motivo='venta_presencial'`; en ese caso la limpieza histórica funciona aunque
RF-09 esté apagado. La ruta de venta presencial falla cerrada al requerir la
vista, por lo que no puede crear marcadores nuevos en ese estado. Un esquema
parcial, una reserva presencial preexistente, un error de permisos o una lectura
de metadatos fallida abortan el lote. Esta demostración lógica se probó con
dobles; debe confirmarse en MySQL real antes de habilitar la limpieza, y sigue
siendo obligatorio aplicar 008 y sus permisos antes de activar RF-09.
