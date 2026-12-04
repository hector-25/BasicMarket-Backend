# Reservas: preparación aislada, no operativa

El módulo exporta `createReservas(store)`, sin HTTP ni composición de producción.
`mysql-store.js` exporta `createMysqlReservasStore(pool)`; el pool se inyecta y
debe apuntar a la primaria de Catálogo, con conexiones mysql2/promise y solo las
operaciones autorizadas. El adaptador no crea pools ni lee configuración. No
habilitar pedidos hasta verificar esquema, concurrencia y reconciliación reales.
La interfaz es interna;
el llamador debe autenticar y autorizar servicio y actor antes de invocarla, nunca
confiar en headers del cliente. `actorId` y `motivo` son trazabilidad, no credenciales.

El puerto requiere `transaction(work)` con una sola transacción InnoDB: aislamiento,
rollback completo, descarte de conexión ante rollback o commit incierto y error
cerrado. Nunca convertir un commit incierto en éxito ni repetirlo a ciegas.
`get(id)` debe leer estado persistente desde primaria y fallar cerrado ante error.
Dentro de la transacción: `claim(id,hash)` serializa claves incluso inexistentes;
retorna null para nueva o `{hash,result}` para existente. Debe rechazar estados
incompletos; `finishClaim` persiste resultado en esa transacción. `lockProduct`
bloquea producto e inventario y retorna `{activo,disponible,reservado,precio}`;
precio decimal como cadena. `createReservation` usa reloj DB y duración indicada,
guarda cabecera y detalle y devuelve resultado persistible. `changeInventory`
modifica disponible/reservado y escribe historial y auditoría con actor y motivo.
`lockReservation` devuelve estado, método, items y resultado bajo bloqueo;
`isExpired` compara con reloj DB; `transition` registra transición y resultado,
elimina vencimiento solo para efectivo confirmado. Todas las operaciones deben
validar resultados y filas afectadas; errores propagan rollback.

Los SQL 001 y 002 son candidatos manuales no ejecutados ni verificados en MySQL.
La clave se inserta en `reservas_stock_claims` dentro de la transacción: la clave
única serializa competidores y el resultado pendiente no puede confirmarse desde
el adaptador. Un commit incierto devuelve `COMMIT_INCIERTO` y destruye conexión;
Pedidos debe consultar primaria por ID y reconciliar, no asumir rollback.
Al repetir creación se contrasta la huella inmutable y se bloquea la reserva:
se devuelve su resultado actual, incluso si está liberada o consumida, sin
volver a reservar. El llamador debe comprobar el estado, no interpretar toda
respuesta como una reserva activa. Un estado o resultado incoherente falla cerrado.
La auditoría de inventario usa el ID numérico del producto y conserva el ID
íntegro de reserva en JSON; el historial propio identifica cada movimiento.

**La limpieza de vencidas permanece cerrada**: el esquema histórico obliga a un
actor humano y no se inventa un actor de sistema. Requiere un mecanismo de
auditoría de sistema aprobado, reloj DB, lotes, locks y pruebas reales. Hasta
entonces no está cumplido RF-06 ni debe activarse el flujo. La reconciliación
distribuida de Pedidos, autenticación entre servicios, permisos mínimos y pruebas
de migración, aislamiento, locks y commits contra MySQL quedan pendientes. La
autorización de cancelaciones y pagos no es responsabilidad de este puerto.

### Investigación pendiente: liberación segura

`liberar` modifica inventario bajo la transacción de Catálogo, pero por sí solo
no verifica la situación de pago ni autoriza cancelar el pedido. Un vencimiento
local, timeout o commit incierto entre servicios no demuestra que no haya pago:
la futura orquestación debe reconciliar el intento y su resultado con la fuente
autorizada antes de decidir la liberación o compensación; si no puede hacerlo,
debe fallar cerrado y conservar el caso recuperable. Efectivo confirmado no
vence automáticamente. Para una limpieza futura se requieren además selección
limitada con reloj DB, bloqueo y revalidación de cada reserva, transición y
movimientos atómicos e idempotentes, recuperación tras fallos y auditoría con
actor de sistema explícito aprobado. Ningún worker está habilitado actualmente.
