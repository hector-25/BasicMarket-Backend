# Puerto propuesto de guardia de transferencia RF-05

Documento de coordinación, **no implementación ni habilitación**. Su interfaz
definitiva debe acordarse con los responsables de Pedidos, Catálogo y del
almacenamiento de comprobantes antes de conectar Pagos.

## Garantías requeridas

- La adquisición identifica pedido, propietario, clave de intento y método;
  devuelve el importe autoritativo del pedido y prueba una reserva vigente de
  transferencia. La misma identidad debe recuperar la misma operación; otra
  clave o propietario no debe adquirirla.
- La protección debe sobrevivir reinicios y serializar cancelación, caducidad,
  reemplazo de comprobante y revisión. Una lectura previa o un bloqueo de
  proceso no ofrecen esta garantía. La expiración de 24 horas se verifica en el
  servicio responsable, no mediante el reloj del proceso de Pagos.
- La revisión debe identificarse de forma durable por pago, versión del
  comprobante, decisión, administrador y motivo. Las decisiones contradictorias
  y la modificación de la versión durante una revisión deben rechazarse. Los
  reintentos idénticos recuperan la operación, incluso tras una respuesta perdida.
- Antes de aprobar, Pedidos y Catálogo deben confirmar la guardia y el estado de
  la reserva. La operación de sincronización de Pedidos debe ser idempotente y
  consultable por la identidad persistente de revisión; no basta con una llamada
  que pueda expirar sin respuesta.
- Pagos solo expone `pagado` después de comprobar inequívocamente la
  sincronización y registrar localmente el resultado junto con la auditoría en
  una transacción. Una interrupción entre servicios deja una operación bloqueada
  y reconciliable, nunca un pago ficticio ni una liberación automática de stock.
- La reconciliación debe consultar evidencia durable, no interpretar un timeout
  como fallo. El protocolo debe definir qué hacer si la sincronización ocurrió
  pero falló el commit local y cómo prevenir que otra decisión tome su lugar.
- El rechazo, con administrador y motivo, se registra atómicamente y no implica
  pago. Para reemplazar un comprobante rechazado hace falta una guardia vigente;
  el archivo debe ser durable y privado antes de publicar su referencia. Los
  archivos huérfanos y commits inciertos requieren recuperación segura.

## Contratos aún necesarios

1. Acuerdo explícito con Pedidos/Catálogo sobre operaciones de adquisición,
   sincronización, consulta y recuperación; su semántica frente a caducidad y
   cancelación y la identidad exacta de cada operación.
2. Acuerdo con el adaptador de comprobantes sobre identificación, durabilidad,
   lectura autorizada y recuperación de archivos huérfanos. El contrato público
   no define una transacción común entre sistema de archivos y MySQL.
3. Diseño acordado de persistencia de versiones y revisiones, exclusión mutua,
   recuperación de commits inciertos, permisos mínimos y migración revisada.

Hasta resolverlos no se añade una ruta de aprobación, no se crea una migración
especulativa y no se marca ninguna transferencia como pagada. La interfaz
existente `pedidos.retener(actor, pedidoId, clave)` solo es un candidato para
inicio: no demuestra por sí misma las garantías anteriores.
