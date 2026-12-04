# Módulo 03 · carrito, pedidos en efectivo y reservas

Pedidos se ejecuta en loopback puerto 4003, activado por `PEDIDOS_ENABLED=true`,
con base y cuenta propias. Gateway y Pedidos verifican la sesión contra Auth a
través del Gateway; las mutaciones exigen origen permitido y doble envío CSRF.

## Estado del MVP

Cierre funcional aprobado el 2 de diciembre de 2026. Verificado en real:
compra en efectivo con reserva, reconciliación administrativa y cancelación con
liberación de inventario, sin reservas duplicadas. Pendientes antes de
producción: registrar al administrador que reconcilia en `historial_pedido`,
auditoría legible con usuario dedicado, concurrencia, timeout distribuido y
limpieza automática de reservas. Detalle en `contrato-RF-03-RF-04.md`.

## Rutas del cliente (a través del Gateway)

- `GET`/`DELETE /api/pedidos/carrito`
- `POST /api/pedidos/carrito/items` `{productoId,cantidad}`
- `PUT`/`DELETE /api/pedidos/carrito/items/:productoId`
- `POST /api/pedidos/carrito/cupon` `{codigo}` — solo vista previa del servidor
- `POST /api/pedidos` — compra en efectivo; cuerpo exacto
  `{clave,modalidad,direccion,metodoPago,cupon}`
- `GET /api/pedidos`, `GET /api/pedidos/:id`
- `POST /api/pedidos/:id/cancelar` `{motivo?}` — con la barrera de cobro activa,
  un pedido con cobro registrado responde `409` con
  `codigo:"CANCELACION_BLOQUEADA"` y un mensaje específico; la vista del pedido
  incluye `cobroProtegido` para que AdminWeb y Flutter no ofrezcan la acción.

Rutas del personal:

- `POST /api/pedidos/:id/estado` `{accion,motivo}` con acciones
  `confirmar|preparar|listo|reparto|entregar|cancelar`
- `POST /api/pedidos/:id/reconciliar` `{motivo}` — solo administrador

El carrito no reserva stock: consulta precios y existencias actuales de Catálogo
en cada lectura y puede reducirse si cambian. Nunca acepta precios, totales,
descuentos ni identidad desde el cliente.

## Compra en efectivo

`metodoPago` solo admite `efectivo`. Tarjeta y transferencia se rechazan hasta
que exista el módulo de Pagos y la validación real de comprobantes.

1. El cliente confirma; el servidor prepara el pedido con snapshots y clave de
   idempotencia por cliente.
2. Pedidos solicita a Catálogo una reserva por producto bajo bloqueo y en orden
   determinista. Si el precio o la cantidad cambiaron, libera y cancela sin
   cobrar.
3. Si la reserva queda incierta, el pedido se conserva recuperable y responde
   `202` con `pendiente_reconciliacion`; no se declara éxito.
4. El personal “confirma” el pedido: eso significa que la tienda lo recibió en
   efectivo, **no** que se haya cobrado. La reserva pasa a `confirmada`.
5. Preparación, retiro/reparto y entrega consumen la reserva al entregar. Un
   fallo al consumir se registra como pendiente y se reconcilia.

El efectivo conserva la reserva hasta cumplimiento o cancelación autorizada; los
plazos de tarjeta y transferencia existen en el adaptador interno, pero sus
flujos públicos están cerrados.

## Frontera interna de reservas

Pedidos llama al Gateway (`/api/interno/catalogo/reservas...`) con una credencial
HMAC de servicio: emisor fijo, vigencia corta, nonce de un solo uso y firma
comparada en tiempo constante. Catálogo la valida en su propia frontera
`/api/catalogo/interno`, sin cookies ni identidad de usuario en cabeceras. Sin
`INTERNAL_SERVICE_KEY` válida en ambos procesos, las rutas responden 503.

El Gateway monta este proxy en `/api/interno`, de modo que reescribe la parte
`/catalogo/...` hacia `/api/catalogo/interno/...`; el segmento `/catalogo` no
debe aparecer dos veces. Distinguir ambos fallos al diagnosticar: un `404`
`{"error":"Ruta no encontrada"}` lo emite el Gateway (la petición nunca llegó al
Catálogo), mientras que `404` `{"codigo":"NO_EXISTE"}` es la respuesta correcta
del Catálogo cuando la reserva no existe. Un resultado incierto en Pedidos
marca `intentos_reserva.estado='incierto'`; no permite asumir que Catálogo no
movió inventario, por lo que exige consulta y reconciliación.

La reserva agrupa productos con un ID UUID generado por Pedidos; repetir la misma
clave y contenido devuelve el resultado previo, y contenido distinto se rechaza.
Si la confirmación en Catálogo tiene éxito pero la transición local falla o su
commit es incierto, Pedidos conserva la reserva y responde resultado incierto;
no ejecuta una liberación compensatoria a ciegas. Una reconciliación posterior
resuelve la confirmación o libera si el pedido quedó cancelado. Ante discrepancia
de precio, primero se cancela bajo el lock del pedido y solo después se libera.
Estas medidas no impiden que una instancia anterior libere stock: no habilitar
la barrera de cobro mientras no se imponga exclusión también frente a versiones
anteriores a nivel de persistencia y se compruebe el despliegue.
La limpieza de vencidas usa reloj y bloqueos de la base, actor de sistema
`sistema_vencimientos` y una tabla de auditoría separada
(`reservas_stock_historial_sistema`); requiere la migración `003` aplicada.

## Roles y estados

Estados: `pendiente_confirmacion`, `confirmado`, `en_preparacion`,
`listo_retiro`, `en_reparto`, `entregado`, `cancelado`.

- Cliente: su carrito y sus pedidos; cancela antes de preparación.
- Cajero: pedidos de retiro, confirmación, preparación, listo y entrega.
- Administrador: todo, incluido reparto, cancelación y reconciliación.
- Repartidor: sin rutas en este módulo; solo consultará pedidos asignados cuando
  exista esa asignación.

## Pruebas y límites

`npm test` cubre núcleo, servicio, rutas HTTP, frontera interna, credencial de
servicio, limpieza y rutas del panel. Los SQL de `sql/` y de
`catalogo/reservas/` son candidatos **no ejecutados**: requieren revisión y
autorización humana. No se ha probado contra MySQL real, concurrencia, fallos
distribuidos ni permisos efectivos; ver `COMANDOS-CMD.md` para el orden manual.
Nunca asumir rollback ante un commit incierto ni liberar una reserva a ciegas.

## Barrera transaccional candidata de cobro

`nucleo.js` implementa `barreraPago` únicamente mediante inyección explícita
`barreraCobro: true`; `server.js` la activa solo cuando
`PAGOS_EFECTIVO_CANDIDATO=true` (apagado por defecto) y no existe una ruta
pública para cambiarla. No es una integración financiera por sí sola. Con esa
opción, adquirir toma `FOR UPDATE` sobre el pedido y exige administrador,
efectivo, pedido pendiente/confirmado y la reserva local confirmada; toma el
total persistido, no un importe del llamador.
Registra intento, actor y auditoría en la misma transacción. Cancelar y entregar
toman el mismo lock y rechazan cualquier barrera o dato inconsistente.
`consultar`, `incierto` y `registrar` son idempotentes para el mismo administrador e intento;
un `COMMIT_UNKNOWN` requiere consultar usando ambos identificadores. No existe
ninguna liberación ni vencimiento automático. `registrar` cambia la barrera a
`pagado` y audita, pero **no verifica por sí mismo ningún cobro**: es un método
interno aislado cuyo futuro llamador debe verificar y persistir previamente el
cobro real en Pagos. `pagado` sigue impidiendo la cancelación, pero no impide
la transición a entrega, sujeta a las demás reglas existentes. La barrera
permanece incluso después de reinicios; no modificarla manualmente como solución
operativa.

La migración manual aditiva `sql/008_barrera_cobro_candidata.sql` requiere
revisión y autorización previa. No es idempotente y su ALTER puede bloquear la
tabla; verificar versión, objetos, privilegios y respaldo. No se ejecutó SQL.
La guardia de Pedidos se define en `sql/009_guardia_cobro_candidata.sql`
(instalación nueva) con `fn_guardia_cobro_activa()` y una vista
`SQL SECURITY DEFINER`; `sql/011_migracion_guardia_funcion.sql` actualiza una
instalación existente sin eliminar ni recrear el trigger. Requiere `EXECUTE`
solo para `bm_pedidos_app`.
Las pruebas actuales usan dobles de lock, no MySQL real. La opción solo existe
para ensayos inyectados: **no activarla en despliegue**. Si alguna instancia
adquiere una barrera mientras otra instancia o versión no la comprueba, o si se
desactiva después de adquirirla, la exclusión deja de ser segura. Antes de
habilitarla debe resolverse un despliegue coordinado sin versiones anteriores,
validar todas las vías de reconciliación y liberación de reservas, la vigencia
real de Catálogo, privilegios y concurrencia InnoDB. Una reserva confirmada en
Pedidos no prueba que Catálogo aún la conserve; una limpieza independiente puede
liberarla. No se activó cleanup y el cobro debe permanecer cerrado hasta que se
garantice la reserva sin vencimiento de forma durable. El servicio interno por
Gateway, autenticación de Pagos y el protocolo de recuperación/compensación
quedan pendientes; no hay un endpoint ni un contrato de cliente nuevo.
# Configuración inicial administrativa

`GET /api/pedidos/configuracion` requiere administrador. Si la fila existe y
los cuatro campos comerciales son NULL devuelve 200 con
`{ "configuracion": null, "tarifaCentavos": "150" }`; la tarifa mostrada
en este ejemplo es ilustrativa: el servidor devuelve la tarifa real persistida.
Si solo algunos campos son NULL, falta la fila, la tarifa es inválida o falla
la dependencia, devuelve 503. El PUT completo existente inicializa la
configuración y conserva su auditoría; no se crean datos comerciales ficticios.
