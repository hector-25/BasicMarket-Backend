# NO EJECUTAR — ensayos futuros de opción A

No son scripts ejecutables. Exigen base aislada nueva, autorización específica,
identidades y auditor independiente; nunca usar scripts antiguos como prueba.
Guardar solo identificadores sintéticos y resultados sin hashes, HMAC, correo,
contraseñas, tokens, configuración o datos personales. Revisar SHOW GRANTS,
roles y PROXY por auditor con visibilidad completa antes y después.

| Caso | Expectativa futura, no observada |
|---|---|
| CALL con datos válidos | COMMIT interno: usuario cliente, credencial, verificación, envío y auditoría relacionados; auditor compara valores no secretos y vencimiento UTC de 15 minutos. |
| Parámetro rol extra | Firma rechaza; no hay rol configurable. |
| INSERT directo usuarios y UPDATE rol/habilitado | Error de privilegio específico 1142/1143, no FK ni sintaxis. |
| CALL con rol cliente ausente | Error; handler interno revierte; ninguna de las cinco filas persiste. |
| Correo duplicado | Error de unicidad; rollback total y sin envío. |
| Fallo en credencial y luego verificación | Inyección controlada separada; rollback total de cada intento. |
| COMMIT indebido tras error | Una vez verificada la precondición, handler revierte; comprobar ausencia aun si caller intenta COMMIT. Hoy diseño bloqueado. |
| Transacción ajena y autocommit=1 | Debe rechazar sin COMMIT ni ROLLBACK ajeno, comprobar cambios pendientes en ambas direcciones; no hay método validado. |
| Instrumentación deshabilitada, XA, START sin DML y autocommit=0 | Ausencia de evento no prueba ausencia de transacción; debe fallar cerrado sin modificar trabajo ajeno. |
| Fallo en envío o auditoría | Handler revierte las cinco inserciones; fallo de canal de auditoría independiente no garantiza persistencia ni expone secretos. |
| Correo y COMMIT incierto | No enviar antes del COMMIT confirmado; ante respuesta perdida no reintentar ni enviar, reconciliar. |
| Caída antes/durante COMMIT | No reenviar; verificar estado mediante auditor independiente. |
| Cuenta app intenta leer auditoría/versiones o DDL/DELETE | Privilegio objetivo denegado; muestras DDL únicamente con aprobación y objeto señuelo aislado. |
| Definer bloqueado | Conexión directa rechazada; rutina ejecuta con EXECUTE y permisos mínimos, sin PROXY. |
| Cambiar roles o usar otras identidades de servicio | Denegado; revisar grants globales, roles activos y obligatorios, privilegios por columna y PROXY. |

Cada DML ordinario en transacción separada y rollback incluso si una denegación tiene
éxito inesperado; detener y conservar evidencia. DDL tiene commit implícito y
no debe considerarse reversible. Auditor verifica cada tabla incluyendo auditoría
y compara roles y versiones contra línea base, que deben conservarse. No conceder
SELECT auditoría a app para facilitar pruebas. Sin aislamiento transaccional
apropiado, auditor no puede ver fila no confirmada: diseñar caso y evidencia por
separado sin exponer secretos ni dejar fixture sin autorización de limpieza.
CALL con COMMIT interno no se revierte por rollback externo, tampoco si una
negativa resulta exitosa: requiere base aislada desechable aprovisionada por
humano y plan autorizado de custodia/restauración de fixtures; no borrar datos
automáticamente. No ejecutar sin resolver la precondición y aprobación separada.

Guardia: usar centinela de solo lectura `SELECT` con etiqueta sintética, en lote
único; salida y código de proceso deben evidenciar que el centinela no aparece
ante cada fallo, sin crear ni modificar tablas. Casos: cada campo NULL, vacío,
incorrecto, base no seleccionada, fase/base incompatibles, versión no MySQL 8.4,
hash y estados incorrectos, error intermedio y desconexión; positivo sí alcanza
centinela. No se ha demostrado que PREPARE fallido termine el cliente real.
