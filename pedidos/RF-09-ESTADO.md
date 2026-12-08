# RF-09: integración candidata, no operativa

La cotización, caja y venta presencial están conectadas por Gateway, Pedidos,
Catálogo y Pagos. `RF09_CAJA_CANDIDATA`,
`CATALOGO_VENTA_PRESENCIAL_CANDIDATA` y `PAGOS_PRESENCIAL_CANDIDATO` permanecen
apagados por defecto. No activarlos sin aprobación humana, revisión manual y
pruebas en MySQL aislado. No se ha ejecutado SQL ni verificado la integración
con MySQL real.

## Flujo candidato

Pedidos guarda intención y huella, usa la reserva existente con precios
decimales convertidos exactamente, comprueba `totalEsperadoCentavos`, protege
la reserva en Catálogo, retiene el cobro, solicita el pago idempotente a Pagos,
consume el inventario con evidencia de pago irreversible y solo entonces marca
la venta `completada`. Una respuesta de pago incierta se consulta con la misma
clave; un fallo conserva la barrera y responde 503 sin compensar por suposición.
Una discrepancia de precio posterior a la reserva queda incierta y no libera
inventario automáticamente.

## Rutas

- `POST /api/pedidos/cajas`, `GET /api/pedidos/cajas/actual`,
  `GET /api/pedidos/cajas`, `POST /api/pedidos/cajas/:id/cierre`,
  `GET /api/pedidos/cajas/:id/ventas`.
- `POST /api/pedidos/ventas-presenciales/cotizacion` (vista previa sin reserva).
- `POST /api/pedidos/ventas-presenciales` (venta en efectivo).
- `GET /api/pedidos/operaciones/:clave` (consulta del propietario).
- `POST /api/pedidos/operaciones/:clave/reconciliar` con cuerpo `{}`: exige
  cajero propietario, origen y CSRF, reconstruye la solicitud desde la intención
  durable, verifica su huella y reanuda con la misma clave. No crea otra venta.
- Internas: guardia de venta en Pedidos, proteger/consultar/consumir en Catálogo
  y cobro/consulta en Pagos, reenviadas por Gateway con HMAC de servicio.

Las interfaces web y móvil obtienen el detalle de una venta de la misma lista
`GET /api/pedidos/cajas/:id/ventas`; no existe una ruta adicional de venta.

## Barreras y límites

El preflight comprueba tablas, columnas, índice y presencia de guardias de caja;
cada guardia de cobro también consulta la reserva protegida a Catálogo con HMAC.
Catálogo comprueba su vista de guardia antes de responder. La existencia por
nombre **no verifica el contenido del trigger** ni sustituye la revisión humana
de definición, permisos y protección en todas las instancias. Fallos de esquema,
permisos, Catálogo o Pagos responden cerrado; las pruebas con dobles no acreditan
serialización real ni disponibilidad del flujo completo. El resumen del dashboard
cuenta pagos presenciales históricos y conserva RF-05 antes de aplicar la 005,
según `Backend/pagos/README.md`.

## Migraciones candidatas

Pedidos: `013_caja_rf09_candidata.sql`, `015_venta_rf09_candidata.sql`,
`017_venta_rf09_fases_candidata.sql`; permisos `014_permisos_caja_rf09_candidatos.sql`
y `016_permisos_venta_rf09_candidatos.sql`.
Catálogo: `catalogo/reservas/008_guardia_venta_presencial_candidata.sql` y sus
permisos comentados.
Pagos: `pagos/sql/005-presencial-candidato.sql` y sus permisos comentados.
Todas requieren revisión, respaldo y aplicación manual autorizada. Revisar
bloqueos y `SELECT FOR UPDATE` con la versión MySQL objetivo. No ejecutar SQL,
modificar credenciales, activar flags ni realizar cobros reales sin autorización
separada.
