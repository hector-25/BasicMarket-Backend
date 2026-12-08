# RF-03 · Cotización y recuperación candidatas, etapa 3.3.1

**Estado: emisión candidata; aprobación bloqueada.** La emisión responde 503
por defecto. Puede conectarse explícitamente mediante
`RF03_COTIZACION_CLIENTE_CANDIDATA=true`, tras revisión y aplicación humana
del SQL y permisos candidatos 020–021. La aprobación y recuperación siempre
responden 503; no se crean intentos, pedidos ni reservas.

El motor `cotizacion-cliente.js`, conectado opcionalmente a HTTP:
recibe actor y cuerpo del contrato, reutiliza `core.preview`,
`core.coupon`, `core.couponUsed` y `core.tarifaCliente` y calcula importes en
centavos. Retorna `id`, `clienteId`, modalidad, dirección, método, cupón
(`null` o `{codigo,id,porcentaje}`), `items` (producto, nombre, cantidad,
precio y subtotal en centavos) y subtotal, descuento, tarifa y total en
centavos como cadenas. El snapshot pertenece al cliente autenticado.
El adaptador aislado `cotizacion-cliente-store.js` permite persistir el snapshot
con dueño, estado y vigencia explícita usando las migraciones candidatas 020–021.
La composición interna `createGenerarYGuardarCotizacion({core,store,uuid})` de
`cotizacion-cliente-persistida.js` retorna una función `(actor,input,vigenteHasta)`
que calcula el snapshot y espera su persistencia antes de retornar. No establece
una duración predeterminada. La composición HTTP calcula la vigencia en el
servidor: cinco minutos por defecto, configurable con
`RF03_COTIZACION_VIGENCIA_MS` como entero positivo. El motor usado por separado
no representa un registro durable.
La vista previa no reserva ni garantiza precio. La lectura de carrito, cupón, tarifa y catálogo
no es una instantánea distribuida; aprobación debe revalidar cada componente.

## Contrato candidato autorizado

Solo cliente autenticado a través del Gateway; mutaciones sujetas a la política
existente de origen y CSRF. Importes en centavos calculados por el servidor.

| Método y ruta | Cuerpo | Resultado previsto |
| --- | --- | --- |
| POST `/api/pedidos/cotizaciones` | `{modalidad,direccion,metodoPago,cupon}` | 201 `{cotizacion:{...snapshot,estado,vigenteHasta}}` tras commit; el snapshot contiene identificador y propietario, productos, cantidades, precios, cupón, modalidad, dirección, tarifa, subtotal, descuento y total. No implica reserva ni garantiza precio. |
| POST `/api/pedidos/cotizaciones/:id/aprobar` | `{clave}` | Aprueba el snapshot y prepara un intento idempotente por propietario y clave; no debe afirmar éxito hasta verificar la reserva. |
| GET `/api/pedidos/intentos/:clave` | Sin cuerpo | Solo propietario; 404 indistinguible para clave inexistente o ajena. |

El contrato de recuperación asigna 200 a confirmado, 202 a pendiente, 409 a
cambio o rechazo y 503 a indisponibilidad; todavía no está implementado.
Efectivo es el único método operativo
actual; transferencia permanece deshabilitada y tarjeta fuera de alcance.

## Bloqueos antes de habilitar aprobación y recuperación

- Persistir el snapshot y el intento de modo durable, vincular la clave al
  propietario y detectar reutilización con contenido distinto incluso bajo
  solicitudes concurrentes y commit incierto.
- Comparar bajo los bloqueos apropiados carrito, cupón, tarifa y snapshot antes
  de preparar el pedido; comparar también cada precio y cantidad autoritativos
  retornados por Catálogo al reservar. Un total idéntico no prueba igualdad de
  los componentes. El cliente no es fuente de precios ni de identidad.
- Coordinar Pedidos y Catálogo sin transacción distribuida: conservar la misma
  clave e identificador de reserva ante timeout, recuperar estado durable y no
  liberar ni declarar rechazo si el resultado es incierto.
- Revisar cómo limitar a una sola aprobación por cotización y resolver carreras
  entre claves distintas, cambios de carrito y última unidad; preparar migración
  candidata y permisos mínimos si se requieren, sin ejecutarlos.
- Probar contra MySQL real autorizado: concurrencia, fallos entre servicios,
  migración ausente o parcial, recuperación tras reinicio y aislamiento de dueño.

El `POST /api/pedidos` legado permanece sin cambios y no adquiere las nuevas
garantías de aceptación. RF-09 y su cotización presencial tampoco cambian.
