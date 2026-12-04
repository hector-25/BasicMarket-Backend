# NO EJECUTAR — borrador no ejecutable de permisos y auditoría

Solo especificación de casos, sin SQL ni GRANT ejecutables. Requiere diseño final
y aprobación por etapa. `permitidas.sql` y `denegadas.sql` contradicen opción A y
no deben ejecutarse. Sin resolver atomicidad ante invocador no hay criterio de
aceptación del registro completo ni autorización para probarlo en servidor.

## Preparación futura y evidencia

Auditor independiente comprueba instancia, esquema aislado aprobado, identidad,
host, UUID, puerto, versión, TLS, CA y visibilidad total por canal independiente.
App, definer bloqueado, migrador y auditor son identidades separadas. Antes y
después inspecciona privilegios efectivos globales, de esquema, tabla y columna;
roles directos, indirectos, obligatorios y activos, PROXY y todas las identidades
utilizadas por el servicio. Una concesión amplia puede anular las restricciones
por columna. Revisar rutina y DEFINER, InnoDB, restricciones, roles y versiones.
Si falta visibilidad o cambia el entorno: detener, conservar evidencia y no reparar.

Registrar ID de caso, fecha, fase, operador y auditor identificados de forma
controlada, hashes aprobados de archivos incluida guardia, versión de cliente,
resultado esperado/observado y código de error. Proteger la evidencia; no guardar
salidas crudas, SQL, contraseñas, hash bcrypt, HMAC, tokens, correos, claves
privadas ni datos personales. Los hashes de archivos no son hashes de usuario.
El auditor confirma ausencias sin publicar valores. Retención y custodia pendientes.

## Matriz de casos futuros por identidad

| Identidad | Positivo previsto | Negativos independientes: error por privilegio objetivo |
|---|---|---|
| Registro público | Solo EXECUTE rutina aprobada | Todo acceso directo a tablas, UPDATE rol_id o habilitado, DELETE, DDL, GRANT, acceso a otro esquema. |
| DEFINER | SELECT roles y EXECUTE propio; INSERT columnas mínimas de usuario, credencial, verificación, envío y auditoría | Login directo rechazado si ACCOUNT LOCK; sin PROXY ni roles extra; UPDATE y privilegios ajenos no concedidos. |
| Migrador temporal | DDL y registro mínimos revisados por etapa | Sin GRANT OPTION, gestión de cuentas ni acceso a otros esquemas; revocación verificada. |
| Auditor | Revisar privilegios, metadatos, roles, versiones y auditoría en ámbito aprobado | Sin identidad app compartida ni divulgación de datos sensibles. |
| Otra identidad de servicio | Ninguna vía de creación de identidades definida | Sin INSERT usuarios ni UPDATE rol_id/habilitado; inspeccionar grants efectivos y rutas alternativas. |

Las demás identidades aún no están definidas. Detallar concesiones por columna según
consultas aprobadas. Para cada columna propuesta, diseñar caso permitido separado
con fila y valor válidos, control de efecto y rollback; para cada columna no
concedida, diseñar denegación independiente. No asumir concesiones de tabla
completa. Registro público no obtiene SELECT ni INSERT de auditoría.
Errores 1142/1143 son orientativos: confirmar objeto y operación; sintaxis, FK,
CHECK, objeto inexistente o falta de otro permiso no demuestran denegación.

## Ciclos de prueba y aislamiento

1. Auditor confirma ausencia del fixture y compara los cuatro roles y versiones
   con estados, hashes de archivos y fechas, once tablas y objetos visibles.
   Mantener ventana exclusiva y sesión sin reconexión.
2. Con datos sintéticos y permisos finales, probar CALL sin rol; auditor
   comprueba asociación usuario-cliente, credencial y verificación tras resultado
   confirmado. Rol adicional, INSERT directo y rol privilegiado deben denegarse
   o fallar por firma según corresponda.
3. Ensayar fallo aislado de usuario, credencial, verificación, envío y auditoría;
   handler propio revierte y auditor confirma ausencia. COMMIT hostil tras error
   debe comprobarse; hoy no hay garantía por precondición no resuelta.
4. Cada DML ordinario negativo usa transacción independiente y rollback incluso ante éxito
   inesperado, seguido de parada. COMMIT incierto se reconcilia mediante auditor,
   sin reintentar ni borrar. DDL confirma implícitamente: muestras con dos objetos
   señuelo distintos y aprobación específica; no limpiar automáticamente.
5. Auditor comprueba once tablas, incluida auditoría, y compara roles/versiones
   contra línea base, sin esperar que desaparezcan. AUTO_INCREMENT puede avanzar.
   Tras rollback la fila de auditoría no puede inspeccionarse: preparar otro caso
   autorizado con datos sintéticos y evidencia protegida, o declarar pendiente.
    Una segunda sesión no debe presumir visibilidad de fila sin commit. CALL con
    COMMIT interno no se revierte externamente: base aislada y disposición de
    fixtures requieren aprobación humana; no limpiar automáticamente.

Una identidad comprometida con INSERT auditoría puede inventar eventos; permisos
de solo inserción no garantizan autenticidad ni inmutabilidad ante administradores.
Política de actor, motivo, eventos fallidos y conservación requiere decisión.
