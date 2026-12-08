# Pagos RF-05: flujo candidato de efectivo

## Lectura para dashboard RF-08/RF-12

`GET /api/pagos/resumen` devuelve únicamente `{ "pagosConfirmados": 0 }`
(el número es ilustrativo): cuenta los registros de `intento_pago` con estado
`pagado` y también los pagos
presenciales confirmados, sin paginación ni datos individuales. Solo administrador con
sesión validada; sin caché. Los errores de sesión, consulta, esquema o resultado
no se sustituyen por cero. `PAGOS_RESUMEN_ENABLED=true` habilita esta lectura de
forma independiente del efectivo; está apagada por defecto y comparte la
configuración y restricciones existentes del pool de Pagos, incluyendo desarrollo
local y permisos de lectura. No habilita efectivo ni transferencia. El Gateway
enruta esta lectura y exige el rol administrador. La selección explícita y sus
requisitos de migración se detallan en la sección RF-09.

En `Backend/.env.example`, `PAGOS_RESUMEN_ENABLED=false` mantiene la lectura
deshabilitada. El valor exacto `true` permite crear el pool para esta lectura
sin activar efectivo; se siguen exigiendo las variables de conexión de Pagos,
usuario independiente no root, host local y `NODE_ENV=development`. Si faltan
estos requisitos, el servicio responde 503. No incluir credenciales reales en
el archivo de ejemplo.

El propietario aprobó el cierre funcional MVP del efectivo y autorizó iniciar
transferencias el 4 de diciembre de 2026. Las pruebas registradas incluyen 29
focalizadas de backend, 131 de Pedidos/Pagos, 28 de AdminWeb y 24 de Flutter,
además de verificación manual del 3 de diciembre. El flag de efectivo permanece
apagado por defecto; esta aprobación no habilita producción ni pagos reales.

## Estado de la integración candidata de efectivo

El frontend contempla `POST /api/pagos/efectivo` con cuerpo exacto
`{pedidoId,clave}` (UUID) y `GET /api/pagos/pedido/:pedidoId` para propietario
o administrador. La respuesta prevista es `{pago:{id,pedidoId,metodo,estado,
importeCentavos}}`; 404 únicamente significa ausencia comprobada después de
verificar propiedad, nunca un fallo de autorización o dependencia, que debe
permanecer cerrado o incierto. Existe integración candidata con dobles; el flag
`PAGOS_EFECTIVO_CANDIDATO` está desactivado por defecto y ambas rutas responden
503 mientras esté apagado. No es autorización de activación ni garantía de producción.

**Alcance del módulo (4 de diciembre de 2026):** solo **efectivo y transferencia
bancaria**. La transferencia está aprobada pero aún no implementada. PayPhone y
el pago con tarjeta quedan fuera del alcance como mejora futura: no se exponen
en las interfaces, sus rutas permanecen cerradas y el adaptador
`adaptadores/payphone.js` se conserva sin eliminar tablas ni componentes. El
respaldo del DERCAS previo es
`DERCAS_BasicMarket.antes-alcance-efectivo-transferencia.docx`.

Para desambiguar la ausencia de la ruta inexistente, se devuelve
`404 {"codigo":"PAGO_NO_EXISTE"}` solo después de autorizar,
verificar pedido y propiedad y consultar definitivamente Pagos. Ningún otro 404
significa ausencia. Ante resultado incierto o dependencia no disponible debe
responder 503 y no presentar el pedido como no pagado. Para la interfaz, se
prevén `preparado` (todavía no confirma cobro), `incierto` (reconciliación
necesaria) y `pagado` (solo después de persistir el cobro y sincronizar Pedidos).
Estos estados están cubiertos en el flujo HTTP con dobles; no son evidencia de
funcionamiento contra MySQL real. Repetir `POST` con la misma clave y el mismo
administrador reconcilia `preparado`/`incierto` sin crear otro cobro; otra clave
u otro administrador devuelven conflicto. La garantía es del servidor: el
navegador solo conserva la referencia para ofrecer la recuperación.

La vista de pedido expone `cobroProtegido` cuando la barrera está activa. AdminWeb
y Flutter ocultan «Cancelar pedido» en ese caso y explican el motivo; el servidor
sigue validando y responde `409` con `codigo:"CANCELACION_BLOQUEADA"` y un mensaje
específico. Otros conflictos `409` conservan su mensaje genérico. Las pruebas
focalizadas confirman que repetir el cobro con la misma clave reutiliza el pago y
que otra clave sobre un pedido pagado no crea un cobro adicional.

Se prepararon las propuestas `../pedidos/sql/009_guardia_cobro_candidata.sql`
y `../catalogo/reservas/005_guardia_cobro_candidata.sql`, que crean
`fn_guardia_cobro_activa()` y vistas `SQL SECURITY DEFINER` sobre el trigger.
Para instalaciones que ya tenían la guardia anterior existen las migraciones
`../pedidos/sql/011_migracion_guardia_funcion.sql` y
`../catalogo/reservas/007_migracion_guardia_funcion.sql`. La solución se aplicó
manualmente y se verificó desde Node.js con los usuarios limitados; los archivos
del proyecto no se ejecutaron automáticamente. La adquisición candidata del
marcador y la comunicación entre servicios existen en código, pero faltan
comprobación efectiva de SQL, privilegios, concurrencia InnoDB y garantías de
despliegue y rollback. No activar el cobro hasta revisarlas y obtener
autorización humana.

### Preflight y ejecución manual futura

Únicamente tras revisión humana, con respaldo y destino confirmados, un DBA puede
inspeccionar MySQL 8.0.16 o superior (recomendado 8.4) en el puerto 3307. Desde
CMD, con un `login-path` local previamente configurado y sin credenciales en
argumentos, son consultas de solo lectura:

```cmd
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SELECT VERSION(), @@port; SHOW DATABASES;"
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SHOW CREATE TABLE basicmarket_pedidos_mvp.pedidos; SHOW CREATE TABLE basicmarket_catalogo_mvp.reservas_stock; SHOW TRIGGERS FROM basicmarket_pedidos_mvp; SHOW TRIGGERS FROM basicmarket_catalogo_mvp;"
```

El DBA debe inspeccionar `SHOW GRANTS` para cada cuenta efectiva, roles heredados
y definers: un GRANT previo de tabla completa no queda restringido por otro de
columnas. Pedidos necesita SELECT y UPDATE sobre las tres columnas de barrera,
además de sus permisos existentes; Pagos necesita SELECT/INSERT y UPDATE de
`estado` en `intento_pago` para sus bloqueos y cambios, e INSERT en auditoría.
En MySQL 8.4, `SELECT ... FOR UPDATE` exige `SELECT` y al menos uno de
`UPDATE`, `DELETE` o `LOCK TABLES`; comprobar por tabla los privilegios efectivos
y también los del definer para consultas ejecutadas por triggers. Las propuestas
de Pedidos y Pagos incluyen UPDATE en las tablas que bloquean, pero deben
comprobarse con sus consultas exactas y sus cuentas reales. La adquisición futura
de la guardia debe comprobar también los permisos de `reservas_stock` y el
funcionamiento del trigger bajo su definer; no conceder UPDATE/DELETE sobre la
guardia a la cuenta de aplicación por resolver a ciegas un fallo de privilegios.
Consultar [lecturas de bloqueo MySQL 8.4](https://dev.mysql.com/doc/refman/8.4/en/innodb-locking-reads.html).
Catálogo no
debe poder borrar o modificar la guardia ni alterar o eliminar el trigger.
No aplicar scripts sobre un esquema existente sin revisar objetos, colisiones,
usuarios, permisos, datos y respaldo. Ningún comando de escritura está autorizado
por este documento. El orden definitivo, los permisos manuales, las variables de
entorno y la prueba funcional mínima están en
[`MIGRACION-EFECTIVO.md`](./MIGRACION-EFECTIVO.md); siguen requiriendo
autorización humana independiente. DDL puede hacer commit implícito y bloquear
tablas. Para revisión del DBA, la forma de invocar cada propuesta desde
`Backend` en CMD es:

```cmd
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pedidos\sql\008_barrera_cobro_candidata.sql
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pedidos\sql\009_guardia_cobro_candidata.sql
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < catalogo\reservas\005_guardia_cobro_candidata.sql
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\003-efectivo-candidato.sql
```

En una instalación existente con la vista anterior, no repetir `009`/`005`:
aplicar `011_migracion_guardia_funcion.sql` y
`007_migracion_guardia_funcion.sql`, y volver a conceder `EXECUTE` sobre cada
función al usuario de su microservicio.

El proceso independiente escucha solo en `127.0.0.1`, puerto `PAGOS_PORT`
(4004 por defecto), con `npm run dev:pagos`. Flag apagado deja todas las rutas
cerradas con 503. Con flag candidato y configuración consistente, Gateway solo
reenvía las dos rutas previstas; ambos bordes validan sesión/rol y exigen origen
y CSRF en escrituras. La comunicación Pagos–Pedidos usa HMAC de servicio a
través del Gateway. Cajero, transferencia y PayPhone/tarjeta permanecen
cerrados.

## Persistencia candidata aislada

`adaptadores/mysql-intentos.js` acepta un pool inyectado y prepara y confirma
intentos candidatos. Guarda importe entero positivo en
centavos, clave UUID única, pedido, actor y método; inserta auditoría con actor
y motivo en la misma transacción. Un duplicado idéntico devuelve el intento;
una clave usada con otros datos causa conflicto. Un fallo de commit es incierto:
descartar conexión y reconciliar por la misma clave, nunca presumir éxito.
El adaptador no verifica por sí solo el importe ni la reserva: esa obligación
corresponde al orquestador y a las guardias de los otros servicios.
Un índice único sobre una columna generada excluye intentos simultáneos para el
mismo pedido: únicamente `abandonado` deja de ocuparla. Una nueva clave puede
crear un intento tras un abandono local confirmado; la clave histórica sigue
reservada y repetirla devuelve su estado, incluso si fue abandonado. Cualquier
otro estado conserva la exclusión por defecto. Las transiciones locales son
`preparado` → `abandonado` o `preparado` → `pagado`, bajo lock de fila,
con auditoría atómica y repetición idempotente para el mismo actor.
El actor suministrado no está autenticado por el adaptador: el llamador deberá
verificar identidad y autorización. Abandonar no cancela pedidos, ni reembolsa,
ni demuestra ausencia de cobro externo. El abandono no se expone por la API de
efectivo. No existe integración de transferencias, caja ni PayPhone; el pago con
tarjeta queda fuera del alcance de esta versión.
La liberación es segura exclusivamente en este componente aislado, donde nunca
se inicia ninguna operación externa. Antes de conectarlo a cualquier cobro será
imprescindible impedir el abandono hasta demostrar durablemente que no hubo
cobro ni resultado incierto, y probar la concurrencia con MySQL real.
La identidad del actor es una cadena decimal canónica positiva compatible con
`BIGINT UNSIGNED` (hasta 18446744073709551615); pedido, intento y clave son UUID.
Las consultas convierten actor a texto para no perder precisión en JavaScript.

Una consulta GET previa no protege contra cancelación: la integración candidata
retiene primero el pedido y después la reserva real en Catálogo. La validez de
los triggers frente a procesos viejos debe probarse en MySQL antes de habilitarla.
No hay validación real de caja; ningún cobro de cajero puede habilitarse sin
verificar propiedad y estado de su caja.

El archivo `sql/001-candidato.sql` define `intento_pago` y `auditoria_pago`
en `basicmarket_pagos_mvp`, para MySQL 8.0.16+ con CHECK efectivo. No es una
migración idempotente ni contempla una base preexistente: revisar primero el
esquema y permisos; no ejecutarlo sobre datos existentes. Tras revisión y
autorización humana separada, un administrador con permisos adecuados y perfil
local `admin_local` previamente configurado puede ejecutar desde `Backend` en
CMD, apuntando a MySQL 8.4 en el puerto 3307:

```cmd
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\001-candidato.sql
mysql --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\002-permisos-candidato.sql
```

Verificar previamente destino, perfil, versión, cuenta y ausencia de objetos;
no ejecutar sobre datos existentes. El perfil se configura localmente sin
credenciales en argumentos ni archivos del proyecto. El segundo script concede
SELECT/INSERT, UPDATE de la sola columna `estado`, e INSERT de auditoría a
`'bm_pagos_app'@'127.0.0.1'`, sin crear usuario. La cuenta debe existir y ser
exclusiva; revisar también privilegios preexistentes que estos GRANT no revocan.
No se ejecuta SQL ni se crean usuarios desde la aplicación. Falta comprobar
ambos scripts y contención transaccional con MySQL 8.4 real y autorizado.

No se ha verificado conexión MySQL ni instalación de estas tablas o permisos; no
se han realizado cobros ni consultas PayPhone. Las pruebas usan dobles.
El esquema SQL es candidato ejecutable y no se ha ejecutado. No se
instalaron dependencias ni se ejecutó SQL. No usar datos de tarjeta ni credenciales
en logs o persistencia. HTTPS es obligatorio en despliegue.

La [documentación oficial PayPhone](https://docs.payphone.app/) se conserva solo
como referencia para una mejora futura: el pago con tarjeta está fuera del alcance
de esta versión y no se ha elegido ni implementado un flujo. Si se autoriza más
adelante, la confirmación deberá consultar al proveedor desde el servidor y
reconciliar resultados inciertos, sin confiar en la app, tras validar producto,
contrato e idempotencia y probar únicamente en sandbox autorizado.

Según la [guía oficial del botón](https://docs.payphone.app/boton-de-pago),
este producto es exclusivo web y prohíbe embeber el formulario en WebView o
iframe. El flujo móvil permanece cerrado hasta confirmar una alternativa
compatible. La guía describe Prepare y V2/Confirm y exige confirmar dentro de
cinco minutos después del pago, bajo riesgo de reverso automático. Una futura
integración debe verificar desde el servidor monto, moneda e identificadores
contra el intento persistido; no guardar ni registrar la respuesta sensible del
proveedor.

Pendientes bloqueantes: contrato HTTP y roles; modelo y permisos mínimos revisados;
idempotencia persistente y concurrencia real; auditoría; coordinación fiable con
Pedidos/Catálogo, reserva de 30 minutos (efectivo) y 24 horas (transferencia),
expiración y reconciliación distribuida; comprobantes y aprobación administrativa;
control de propiedad; pruebas de fallos y sandbox autorizado. Pedidos sigue
admitiendo solo efectivo. Este entregable no es un MVP de pagos.

## Componente local aislado de comprobantes

`adaptadores/comprobantes-local.js` recibe directorio absoluto y límite de bytes
inyectados; no lee variables ni está conectado al servidor. La configuración
por entorno queda pendiente al integrarlo. Usa UUID aleatorio, creación exclusiva,
sin seguir enlace final y modo 0600, en directorio existente propiedad del proceso
con modo privado. Rechaza ancestros enlazados o escribibles por terceros y rutas
dentro del directorio de trabajo. Es indispensable que el directorio esté fuera de
todas las rutas públicas, que no existan procesos no confiables con el mismo UID y
que se mantenga respaldo manual; el componente no puede demostrar esas condiciones.

Windows permanece cerrado porque no se verifican ACL. Node no ofrece aquí `openat`
para fijar los directorios: la protección supone que ningún proceso con permisos
puede sustituirlos durante la operación. Los archivos se reconocen por firma PNG,
JPEG o PDF, **no se valida su estructura completa ni se descarta malware o contenido
activo**; no usar esa comprobación como garantía de seguridad. La escritura está
deshabilitada incondicionalmente hasta contar con validación integral y tratamiento
seguro; no conectar este componente a entradas de usuarios.
Un fallo posterior a la creación puede dejar un archivo parcial; no se borra
automáticamente ningún archivo. Se requiere reconciliación y limpieza manual segura.
# Candidato RF-09: efectivo presencial

`PAGOS_PRESENCIAL_CANDIDATO` está apagado salvo valor explícito `true`. Las
rutas internas requieren HMAC de Pedidos; la consulta de evidencia también
admite HMAC de Catálogo y devuelve datos mínimos. Antes de habilitarlo se debe
revisar y aplicar manualmente `sql/005-presencial-candidato.sql` y permisos,
verificar la integración Gateway/Pedidos/Catálogo y probar MySQL real. No se ha
ejecutado SQL. Un 404 o timeout no demuestra ausencia de cobro; reconciliar con
la misma clave. El pago registrado no acredita consumo ni venta completada.

El resumen requiere `PAGOS_RESUMEN_ENABLED=true` y consulta ambas tablas en una
sola sentencia, independientemente de `PAGOS_PRESENCIAL_CANDIDATO`. Ante fallos
de permisos, conexión u otro error devuelve 503, nunca cero ni un total parcial.
Si la migración 005 aún no está aplicada y `pago_presencial` no existe, conserva
el conteo RF-05 solo después de comprobar que `auditoria_pago_presencial` tampoco
existe o está vacía: la auditoría se inserta en la misma transacción que cada
pago, por lo que una fila de auditoría sin su pago implica histórico incompleto y
responde 503. Esta continuidad de RF-05 antes de 005 se probó con dobles; debe
verificarse en MySQL real antes de habilitar el resumen. No ejecutar SQL sin
autorización.

El adaptador presencial fija READ COMMITTED antes de la transacción: la
unicidad de InnoDB serializa los intentos y, tras una colisión, una lectura sin
`FOR UPDATE` compara la fila confirmada. Pago y auditoría se insertan en la
misma transacción. Para que la fila pagada sea inmutable frente al servicio,
revisar manualmente todos los privilegios efectivos y roles de su cuenta:
SELECT e INSERT en `pago_presencial` y solo INSERT en
`auditoria_pago_presencial`, sin UPDATE, DELETE ni permisos de DDL,
TRIGGER o administrativos. Esos privilegios no impiden que una cuenta con INSERT
cree registros falsos si está comprometida, ni restringen a administradores u
otras cuentas privilegiadas; controlar y auditar esos accesos por separado.
Verificar con MySQL real permisos efectivos, aislamiento, concurrencia y commit
incierto antes de activar. Los tests con dobles no prueban estas garantías.
