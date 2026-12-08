# RF-03 · Bloqueo de compra: avance parcial

> **Decisión del propietario:** etapa 4.1 aplazada e incompleta por riesgos de
> concurrencia distribuida. Se conserva el vaciado manual operativo del MVP y
> este código candidato, junto con las migraciones 022 y 023, como respaldo.
> Mantener `RF03_BLOQUEO_CARRITO_CANDIDATO` desactivado. Los requisitos del
> DERCAS permanecen vigentes; no iniciar otra etapa sin autorización.

## Evaluación de simplificación

No se identificó una limpieza local segura con las transacciones actuales. El
intento confirmado en Pedidos no es prueba irreversible del estado de la reserva
en Catálogo, que puede liberarse. Además, una cancelación puede recibir ausencia
de reserva mientras una creación anterior sigue en vuelo y termina después.
Los bloqueos locales no serializan esas operaciones entre bases independientes.
Una consulta remota anterior a la limpieza tampoco elimina esa carrera. Las
pruebas enfocadas existentes pasan con dobles, pero no demuestran seguridad de
esos intercalados. Se recomienda aplazar el vaciado automático, mantener el
vaciado manual y el candidato desactivado hasta contar con un protocolo durable
entre servicios y pruebas de concurrencia autorizadas; no asumir que un timeout
o un `not_found` prueba un fallo definitivo.

## Continuación: rechazo terminal aislado, todavía sin activar

### Frontera interna encaminada (continuación)

Catálogo compone opcionalmente el servicio terminal con
`RF03_RECHAZO_TERMINAL_CANDIDATO=true`; por defecto está apagado. El cliente
RF-03 candidato envía `x-rf03-rechazo-terminal: 1` únicamente al crear; el
Gateway lo reenvía solo en esa ruta después de verificar la credencial interna y
Catálogo vuelve a verificarla. Si Catálogo no tiene el modo configurado, devuelve
503, no un rechazo genérico. Tras commit de un rechazo durable, esa solicitud
recibe 409 con `codigo: RECHAZO_RESERVA_TERMINAL`, `reservaId` y `motivo`
(`STOCK` o `PRECIO`). El cliente solo lo clasifica como terminal cuando el
cuerpo tiene exactamente esos campos y corresponde al ID solicitado; respuestas
ambiguas se mantienen como conflicto o resultado incierto. El servicio candidato
de Pedidos conserva el marcador también ante este 409; no se ha conectado al
servidor porque permanecen las carreras descritas abajo. El cliente legado y
RF-09 no envían la cabecera ni consumen el contrato nuevo.

La autenticación HMAC existente autentica la **petición**, no firma la respuesta:
la evidencia depende de la confianza en el transporte loopback y Gateway y no
es una prueba criptográfica del emisor ni protege contra procesos locales
hostiles. Tampoco demuestra la ausencia de instancias antiguas o bases distintas.
No usarla para desbloquear hasta resolver estas limitaciones y la coordinación.
No activar flags ni aplicar migraciones automáticamente.

`catalogo/reservas/index.js` admite la opción interna explícita
`rechazoTerminalCandidato`: ante stock o precio rechazado, guarda el resultado
en el claim existente en la misma transacción y solo informa el rechazo después
del commit. Reintentos con igual huella recuperan el rechazo aun con la opción
apagada; otra huella produce conflicto. Un commit incierto no es rechazo
definitivo. La frontera candidata se describe arriba; un 409 genérico del modo
legado no acredita que el rechazo sea durable.
No se ha creado ni aplicado SQL adicional para este avance.

No habilitar la composición candidata: en `pedidos/servicio.js`, `cancelar`
puede solicitar liberación antes de que termine un `crear` en vuelo; una
respuesta de reserva ausente no impide una creación posterior. Además, en
`limpieza-carrito-candidata.js`, la lectura remota confirmada puede quedar
obsoleta antes del commit local si se libera o cancela concurrentemente. Los
locks de MySQL de Pedidos no bloquean Catálogo. El claim terminal solo cubre
rechazos de stock/precio en el modo explícito, no cierra esas carreras ni
demuestra que todas las instancias ejecuten el protocolo. `server.js` conserva
el cierre 503 al solicitar el flag. Para continuar hace falta un protocolo
durable interservicio con serialización de cancelación, creación y expiración,
identidad autenticada y transición irreversible de finalización, además de
pruebas reales con commits inciertos y revisión de despliegue sin escritores
legados. No se debe desbloquear el carrito por un 409 o 404 genérico.

La decisión de una única compra activa y prohibición de mutaciones durante su
procesamiento permite prescindir de atribución por lotes, siempre que **todos**
los escritores usen el mismo bloqueo y se excluyan versiones antiguas. El SQL
022–023 sigue sin ejecutarse. Las primitivas conectables en el repositorio y el
núcleo son experimentales y están desactivadas por defecto. El servidor usa el
flujo legado sin consultar la tabla. Si se configura
`RF03_BLOQUEO_CARRITO_CANDIDATO` con cualquier valor distinto de `false`, el
servidor cierra el carrito y las rutas del servicio de pedidos con 503 en lugar
de activar parcialmente el protocolo. No se ha implementado la garantía completa.

`adquirirCompra` y `exigirCarritoLibre` requieren una transacción del llamador:
adquirir el lock de `carritos` antes del marcador y conservarlo hasta el commit;
el pedido, su intento de reserva y el marcador deben crearse juntos. Debe
comprobarse propiedad del pedido y recuperarse la misma clave bajo ese lock;
el reintento con un pedido ya identificado no valida por sí mismo su payload.
La verificación de reserva solo compara componentes y estados; debe provenir
de Catálogo autenticado y no equivale a evidencia durable de limpieza.

La operación interna `limpiarCarritoConfirmado`, conectada solo a una
composición aislada que el servidor no utiliza, implementa
el vaciado, la marca durable `rf03_limpiezas_carrito` y la liberación del
marcador en una transacción. Bloquea carrito, marcador, pedido e intento;
comprueba que el pedido no esté cancelado, el intento local esté confirmado,
que la reserva confirmada coincida en identidad, productos, cantidades y
precios, y que el carrito siga coincidiendo exactamente con el pedido. Un
reintento de limpieza aplicada consulta la marca y no toca un carrito posterior.
Su argumento de reserva debe proceder exclusivamente de una consulta autenticada
a Catálogo: el objeto no constituye evidencia autenticada por sí mismo.

La migración candidata 022 incluye ahora la tabla de marcas y 023 propone sus
permisos mínimos, sin ejecutar. Si una copia anterior de 022 ya se hubiera
aplicado, no reejecutarla: exige revisión y migración incremental autorizada.
No hay pruebas con MySQL real ni garantía de ausencia de interbloqueos; los
tests usan un doble transaccional y no sustituyen esa validación. La reserva
externa puede cambiar después de la consulta: falta resolver su coordinación
con cancelación, vencimiento y liberación de Catálogo antes de conectar.

La composición aislada `composicion-bloqueo-candidata.js` conecta el servicio
con la limpieza solo con el flag explícito `true`; `server.js` deliberadamente
no la usa y continúa cerrando las rutas al solicitar el flag. La orquestación
usa las respuestas del cliente interno de reservas y consulta Catálogo en
reintentos de reservas ya confirmadas; `reservada` no se convierte en
`confirmada`. La confirmación sigue correspondiendo al flujo de personal.
Los rechazos de creación en modo candidato conservan el bloqueo y se consideran
inciertos: `catalogo/reservas/index.js` revierte el claim al rechazar, por lo
que otro POST concurrente o tardío con el mismo ID podría crear la reserva
después del rechazo. Falta un rechazo terminal durable en Catálogo o un
protocolo equivalente antes de liberar con seguridad. Cancelaciones y rechazos
pueden por ello requerir intervención; no activar ni volver a legado con
marcadores activos. Las pruebas del servicio usan dobles de dependencias y no
demuestran autenticidad ni concurrencia interservicio real.

Pendiente para completar: conectar de forma segura la composición al servidor
y coordinar cancelación distribuida;
conservar el carrito y desbloquear únicamente ante rechazo definitivo, mantener
el bloqueo ante resultado incierto y recuperarlo mediante reconciliación. Una
reserva confirmada después de una cancelación concurrente no autoriza borrar.
Faltan pruebas de concurrencia real y commits inciertos en MySQL, análisis del
orden de locks con cancelación y reconciliación, y revisión de los históricos.
Las rutas candidatas de aprobación y recuperación siguen cerradas. El bloqueo
no protege contra escritores anteriores ni cambios directos en la base. Nunca
desactivar un despliegue con marcadores activos para volver al legado: el legado
los ignora; requiere detener escritores y reconciliación manual segura previa.

## Etapa 4.1 · revisión y respaldo propuesto en Windows CMD

**Estado: candidato incompleto, no operativo.** El flag está apagado por
defecto; si se solicita, `server.js` mantiene carrito y pedidos cerrados con
503 (*fail closed*). No se proporciona una orden de activación. Los SQL 022 y
023 son candidatos **no ejecutados por esta sesión**; su presencia en el
repositorio no demuestra el estado de ninguna instalación. No aplicar, conceder
permisos, restaurar ni ejecutar SQL como parte de esta revisión.

Desde la raíz del proyecto, las siguientes lecturas locales no consultan MySQL
ni modifican datos. No mostrar archivos `.env` ni credenciales:

```bat
cd Backend
git status --short
type pedidos\RF03-BLOQUEO-CARRITO-CANDIDATO.md
type pedidos\sql\022_compra_carrito_activa_candidata.sql
type pedidos\sql\023_permisos_compra_carrito_candidatos.sql
```

**Respaldo propuesto, no ejecutado:** antes de cualquier revisión operativa
futura, el responsable debe aprobar por separado alcance, cuenta de solo lectura,
destino privado, capacidad, cifrado, retención y procedimiento de restauración;
verificar también si existen DDL concurrentes y los privilegios mínimos de
lectura requeridos por su versión de MySQL. El siguiente ejemplo es una
propuesta para ese responsable, no un paso autorizado ni un comando ejecutado.
Sustituir los textos ficticios de usuario y ruta fuera del repositorio; la
contraseña se solicita interactivamente, no se escribe en el comando:

```bat
mysqldump --host=127.0.0.1 --port=3307 --user=USUARIO_LECTURA_RESPALDO --password --single-transaction --skip-lock-tables --routines --events --triggers --databases basicmarket_pedidos_mvp > "RUTA_PRIVADA_EXISTENTE\pedidos-respaldo.sql"
```

El comando propuesto lee MySQL y crea un archivo que puede contener datos
personales: no es una operación exclusivamente local. `--single-transaction`
no garantiza coherencia frente a cambios concurrentes de esquema o tablas no
transaccionales. El responsable debe verificar el código de salida, proteger y
validar el respaldo mediante un procedimiento autorizado y aislado; nunca
subirlo al repositorio. No se propone restauración automática.

### Pruebas ejecutadas

Desde `Backend`, con dependencias ya instaladas, se ejecutó exactamente:

```bat
npx jest --runInBand tests/pedidos-servicio.test.js pedidos/limpieza-carrito-candidata.test.js pedidos/composicion-bloqueo-candidata.test.js tests/pedidos-carrito-bloqueo-integracion.test.js tests/pedidos-bloqueo-carrito-config.test.js pedidos/caja-rf09.test.js
```

Resultado: **6 suites y 59 pruebas aprobadas**. Son pruebas automatizadas con
dobles, no pruebas de concurrencia real ni verificación de migraciones,
permisos o autenticación entre servicios en MySQL. No se ejecutó SQL.

### Archivos modificados durante esta sesión de etapa 4.1

La lista describe el trabajo de esta sesión, no todos los cambios previos del
repositorio; se conserva el trabajo preexistente:

- `Backend/pedidos/servicio.js`
- `Backend/tests/pedidos-servicio.test.js`
- `Backend/pedidos/limpieza-carrito-candidata.js`
- `Backend/pedidos/limpieza-carrito-candidata.test.js`
- `Backend/pedidos/composicion-bloqueo-candidata.js`
- `Backend/pedidos/composicion-bloqueo-candidata.test.js`
- `Backend/pedidos/sql/022_compra_carrito_activa_candidata.sql`
- `Backend/pedidos/sql/023_permisos_compra_carrito_candidatos.sql`
- `Backend/pedidos/RF03-BLOQUEO-CARRITO-CANDIDATO.md`
