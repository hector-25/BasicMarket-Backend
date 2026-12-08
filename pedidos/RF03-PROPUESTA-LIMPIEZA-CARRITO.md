# RF-03/RF-04 · Propuesta de atribución y limpieza del carrito

**Estado: propuesta para decisión; no implementada ni autorizada para aplicación.**
Este documento no es una migración ejecutable. No se ha ejecutado SQL, cambiado
el esquema ni habilitado limpieza. El comportamiento actual sigue intacto.

## Problema y alcance

`carrito_items` tiene una fila por cliente y producto, con cantidad absoluta;
`pedido_items` conserva la cantidad comprada, pero no la identidad ni la
historia de las unidades del carrito. `PUT` reemplaza la cantidad absoluta;
un borrado seguido de una nueva inserción puede recrear el mismo producto.
Por tanto, ni comparar cantidades ni restar la cantidad del pedido permite
demostrar qué unidades son posteriores. También pueden existir dos pedidos
preparados sobre las mismas unidades. La limpieza debe fallar cerrada ante
esa ambigüedad, no borrar por aproximación.

Alcance propuesto: compra en línea y sus reintentos o reconciliación; RF-09,
su carrito/cotización presencial y sus tablas no se modifican. No cambia la
reserva distribuida ni se asume que una respuesta incierta sea un éxito.

## Esquema candidato concreto

Es necesario persistir atribución desde **antes** de preparar el pedido y
utilizarla en todas las escrituras del carrito. Se propone una migración
aditiva nueva, numerada después de las existentes una vez verificada la
secuencia, con estos objetos en la base de Pedidos:

1. `rf03_lineas_carrito`: `linea_id` UUID binario o ASCII con collation
   binaria, clave primaria; `cliente_id` y `producto_id` BIGINT UNSIGNED;
   `version` BIGINT UNSIGNED no nulo; `activa` booleano; índice por
   `(cliente_id, producto_id, activa)`. La identidad cambia al borrar y volver
   a añadir; la versión aumenta bajo bloqueo en cada mutación efectiva. Debe
   garantizarse como máximo una línea activa por cliente/producto mediante
   índice único sobre una columna generada que sea el producto solo si está
   activa, o mediante un diseño equivalente revisado para MySQL. La fila
   histórica no se elimina mientras existan referencias.
2. `rf03_lotes_carrito`: `lote_id` UUID, clave primaria; `linea_id` como clave
   foránea; `version_creacion` BIGINT UNSIGNED; `cantidad_restante` INT
   UNSIGNED; índice `(linea_id, version_creacion, lote_id)`. Cada incorporación
   positiva crea un lote nuevo, incluso para el mismo producto. Cantidades cero
   pueden conservarse como historia; la suma de lotes vivos de una línea debe
   coincidir con `carrito_items.cantidad` y no superar 2147483647.
3. `rf03_atribuciones_pedido`: clave primaria `(pedido_id, lote_id)`; claves
   foráneas a `pedidos` y a `rf03_lotes_carrito`; `producto_id`,
   `version_capturada` y `cantidad_capturada` positivas. Cada fila es una
   instantánea inmutable del lote y cantidad incluidos al preparar el pedido.
   El servicio verifica dueño, producto, sumas y consistencia bajo bloqueo;
   no se confía en datos enviados por el cliente.
4. `rf03_limpiezas_pedido`: `pedido_id` clave primaria y foránea a `pedidos`;
   `reserva_id` único y foráneo a `intentos_reserva`; `cliente_id`; estado
   `pendiente` o `aplicada`; `aplicada_en` nullable. La marca `aplicada` y todas
   las modificaciones del carrito se confirman en la misma transacción. Una
   restricción de correspondencia entre reserva y pedido debe comprobarse con
   clave foránea compuesta apropiada o bajo bloqueo y validación explícita.
5. `rf03_compra_carrito_activa`: `cliente_id` clave primaria; `pedido_id` único
   y foráneo a `pedidos`; identifica la única compra con atribución aún no
   resuelta por cliente. Se crea y elimina transaccionalmente, sin caducidad
   automática. No se libera por timeout ni por ausencia de respuesta.

La migración concreta de producción requerirá DDL, índices, restricciones,
permisos mínimos y comprobaciones de versión/esquema revisados por separado.
No se propone una escritura automática de datos históricos: hay que inventariar
carritos e intentos abiertos antes del despliegue. Un lote inicial por fila
existente solo es seguro tras parar escritores antiguos y resolver los intentos
abiertos; no puede reconstruir mutaciones anteriores al corte. Pedidos antiguos
sin atribución no se limpian automáticamente.

## Operación candidata y límites

* Todas las instancias que escriben el carrito deberán usar el mismo protocolo,
  sin convivencia con versiones anteriores o escrituras directas. En cada
  transacción se bloquea primero la fila de `carritos` del dueño, después el
  marcador de compra, líneas y lotes en orden estable; se actualizan juntos
  lotes, versión y `carrito_items`. El despliegue requiere exclusión de
  escritores antiguos, verificación de esquema completo y corte controlado.
* `POST` de una línea nueva crea identidad y lote; si el producto ya existe se
  conserva la semántica actual del endpoint, salvo decisión expresa distinta.
  `PUT` mayor que la cantidad anterior crea un lote por la diferencia; `PUT`
  igual no crea unidades. Un `PUT` menor necesita la política de atribución
  descrita abajo. `DELETE` retira los lotes vivos de esa identidad; una nueva
  inserción crea otra identidad. Nuevos productos y lotes posteriores nunca
  forman parte de una instantánea anterior.
* Al preparar, bajo los mismos bloqueos, se valida carrito y se guardan pedido,
  detalle, atribuciones, marcador de compra y registro de limpieza pendiente
  en una única transacción local. Se permite un solo pedido abierto por cliente
  hasta resolverlo; reintentos con la misma clave recuperan el pedido existente.
  Una segunda clave no debe adquirir las mismas unidades: su respuesta y
  contrato requieren aprobación. Esta serialización reduce disponibilidad y
  puede mantener bloqueada la compra mientras el resultado sea incierto.
* La reserva se solicita fuera de la transacción local, con su identificador
  persistido. Solo una respuesta autoritativa validada de Catálogo para la
  reserva esperada, con productos, cantidades y precios coincidentes y estado
  de reserva válido, permite intentar la limpieza. Un rechazo definitivo no
  limpia; timeout, respuesta ambigua, fallo de dependencia o commit incierto no
  se interpretan como éxito ni como rechazo. El reintento o reconciliación
  consulta o reintenta con el mismo identificador.
* Tras verificar éxito, una transacción local bloquea pedido, intento, carrito,
  marcador, limpieza y atribuciones con un **orden global de locks único**
  acordado también con cancelación y todas las demás rutas. Antes de codificar
  se debe resolver este orden contra los bloqueos actuales; la lista anterior
  no prescribe el orden definitivo. La transacción vuelve a comprobar que el
  pedido no fue cancelado y que la reserva corresponde al pedido; registra el
  estado de reserva y limpia únicamente los saldos aún vivos de los lotes
  capturados, hasta su cantidad atribuida. No toca lotes posteriores ni nuevas
  identidades. Actualiza `carrito_items` según la suma restante y marca
  `aplicada` en la misma transacción. Si la marca ya está aplicada, el reintento
  no vuelve a descontar. Cualquier inconsistencia o esquema parcial aborta.
* Cancelación y limpieza deben serializarse con el mismo lock de pedido y
  comprobar estado durable; si cancelación gana, no limpiar. Si la limpieza
  gana, una cancelación posterior no restaura automáticamente el carrito: la
  política de restauración requiere decisión separada. El resultado de commit
  incierto se recupera leyendo la marca durable, no repitiendo un descuento a
  ciegas. La transacción local no es atómica con Catálogo; la reserva puede
  existir mientras la limpieza queda pendiente de recuperación.

## Decisiones solicitadas al propietario

1. **Reducción absoluta:** al pasar, por ejemplo, de 3 unidades capturadas a 2,
   y después aumentar a 4, ¿debe la reducción retirar primero unidades más
   antiguas o más recientes? Propuesta: antiguas primero; así, al reservar
   aquellas 3, se eliminan solo las 2 antiguas supervivientes y permanecen las
   2 añadidas después. Es una regla de atribución, no una identidad física.
2. **Compra simultánea:** ¿acepta limitar a una compra abierta por cliente,
   incluso si otra clave solicita un carrito distinto, hasta resolver el
   resultado? Deben definirse respuesta HTTP y recuperación sin inventar un
   contrato nuevo. Alternativa: asignaciones exclusivas por lote, de mayor
   complejidad y con una política explícita de disponibilidad.
3. **Resultado al cliente:** si Catálogo reservó pero falla o queda incierto el
   commit local de limpieza, ¿qué respuesta y estado de recuperación deben
   ofrecerse? No debe afirmarse que la limpieza terminó sin evidencia durable;
   tampoco debe tratarse la reserva como fallida ni crear otra.
4. **Históricos y despliegue:** ¿autoriza preparar una migración SQL candidata
   y un procedimiento de corte controlado, sin ejecutarlos? ¿Cómo se resolverán
   manualmente los intentos históricos abiertos y quién aprobará permisos,
   respaldo y aplicación? La autorización de preparar el SQL no autoriza su
   ejecución.
5. **Cancelación posterior:** ¿debe restaurarse algo al carrito después de una
   limpieza ya aplicada? La propuesta base no restaura automáticamente.

## Validación previa a cualquier habilitación

Añadir Jest/Supertest y pruebas transaccionales de integración autorizadas con
MySQL real para: mismo producto aumentado, reducido, borrado y recreado;
productos nuevos; claves iguales y distintas concurrentes; última unidad;
rechazos y timeout de Catálogo; reintentos y reconciliación; cancelación en
carrera; fallo antes/durante/después de commit; reinicio; esquema ausente o
parcial; aislamiento entre clientes; y regresión RF-09. Verificar índices,
restricciones, permisos, locks y bloqueos interservicio. Sin estas pruebas y
revisión humana, la propuesta no representa una garantía operativa.
