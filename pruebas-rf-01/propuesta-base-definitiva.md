# Propuesta de siguiente etapa RF-01: base definitiva

**Pendiente de aprobación humana.** No autoriza crear `basicmarket_autenticacion`, cuentas, privilegios, migraciones ni implementar el backend. Los resultados manuales reportados en el [README](README.md) no demuestran seguridad integral ni autorizan promover el esquema de prueba.

El usuario aprobó exclusivamente la **preparación**, sin ejecución. Los borradores versionados, la matriz de permisos y el procedimiento de recuperación y ensayo están en [`../preparacion-autenticacion/RUNBOOK.md`](../preparacion-autenticacion/RUNBOOK.md). Su aplicación requiere autorización separada para cada operación privilegiada.

## Plan propuesto

1. Revisar el modelo y sus decisiones pendientes frente a RF-01 y la evidencia manual. Preparar migraciones versionadas, trazables y revisadas, con precondiciones, registro de versiones, estrategia de recuperación y tratamiento explícito de fallos parciales de DDL MySQL. No copiar automáticamente la base de prueba ni ejecutar cambios destructivos.
2. Definir una matriz de privilegios **por tabla y operación** a partir de los flujos aprobados, antes de crear `bm_auth_app`. Conceder solo lo imprescindible en `basicmarket_autenticacion`; sin privilegios globales, administración de cuentas ni DDL. Para auditoría, proponer únicamente inserción y las lecturas estrictamente autorizadas, sin actualización ni borrado por la aplicación. Determinar y probar cómo prevenir alteraciones mediante otros caminos; append-only para la cuenta de aplicación no protege frente a administradores privilegiados.
3. Separar la identidad de migraciones de la identidad de aplicación, con permisos limitados a las operaciones y al esquema necesarios, habilitados solo durante la operación aprobada. Los procedimientos privilegiados de creación, concesión, migración, revisión y recuperación requieren revisión y ejecución humana autorizada. Sin secretos ni credenciales en documentación, scripts, pruebas o logs; acordar gestión segura fuera del repositorio.
4. Probar primero en un entorno aislado, con datos sintéticos, incluyendo permisos permitidos y denegados, restauración y fallos parciales, sin conectar aplicaciones reales. Mantener intactos `basicmarket_autenticacion_test` y XAMPP; no borrar ni alterar sus datos, servicios o configuración.

## Limitaciones críticas a resolver

- **CHECK y caducidad:** una comparación entre fechas almacenadas no asegura que un código siga vigente frente al reloj actual; el servidor debe verificar caducidad en cada uso, con reloj y zona horaria definidos.
- **Consumo y concurrencia:** los CHECK no garantizan uso único. Diseñar consumo transaccional atómico condicionado a vigencia y no consumo; probar solicitudes simultáneas, carreras y rollback para asegurar un solo éxito.
- **Límites:** restricciones estructurales no aplican límites temporales ni de intentos o envíos; definir y probar controles persistentes, atómicos y resistentes a concurrencia, conforme a decisiones aprobadas.
- **HMAC:** almacenar un valor y una versión no demuestra seguridad: acordar generación, custodia y rotación de claves fuera de la base, comparación segura y ausencia de códigos y claves en logs.
- **Roles:** FK y valores de rol no garantizan autorización ni asignación legítima. El servidor y gateway deben verificar permisos y restringir el alta pública y los cambios de rol según el contrato aprobado.
- **Auditoría:** definir eventos sensibles, actor, motivo cuando corresponda, integridad, acceso y retención; asegurar consistencia transaccional y probar intentos de modificación o eliminación. No registrar secretos ni datos sensibles.

**Decisión solicitada:** aprobar o corregir este plan y la matriz de permisos y procedimientos que se presenten posteriormente, antes de cualquier creación, concesión o migración. La aprobación de esta propuesta no sustituye la autorización específica de cada operación privilegiada.
