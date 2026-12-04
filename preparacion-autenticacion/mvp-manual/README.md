# Candidatos RF-01 para revisión — no ejecutar

Estos archivos son SQL concreto para revisión, **no una migración aprobada**.
No se conectó MySQL ni se ejecutó SQL; no se garantiza sintaxis, privilegios,
aislamiento o seguridad. Mantener login y registro cerrados por defecto.

* `01-esquema.sql`: diez tablas de 001, sin barrera ni registro 000. No aplicar
  encima de ninguna base existente. No sustituye las migraciones ni su historial.
* `02-roles.sql`: datos de 002; requiere tabla vacía. No crea usuarios.
* `03-intentos.sql`: dos tablas de la propuesta 004, sin triggers ni purga.
  La coordinación crece sin límite; `actualizada_en` no es última actividad.
  Los CHECK no imponen transición irreversible ni atomicidad entre ámbitos.
* `04-grants-candidatos.sql`: solo comentarios. Login y registro público son
  identidades distintas; no se concede nada a la pública. No existe rutina de
  registro ni ruta habilitada. No reutilizar cuenta con grants o roles heredados.

## Protocolo futuro del operador, no autorizado

1. Obtener autorización específica por destino y operación; acordar responsable,
   recuperación y respaldo. Usar instancia aislada y base nueva vacía, nunca
   asumir que una base existente es descartable. Corroborar servidor, puerto,
   versión, esquema, colación `utf8mb4_0900_bin`, TLS, identidad y permisos.
2. En CMD revisar sin conectar, por ejemplo `certutil -hashfile "RUTA_REVISADA"
   SHA256`; comparar con hashes aprobados por canal independiente. Verificar
   firma y ACL del cliente, archivos y CA. Esto no elimina sustitución posterior.
3. Tras autorización separada, un operador podrá usar cliente MySQL verificado
   con contraseña solicitada interactivamente por `-p`, sin contraseña en CMD,
   ficheros, variables, logs ni historial. Confirmar versión y opciones seguras;
   no usar `--force`, desactivar reconexión y usar TLS con identidad verificada
   cuando corresponda. Las opciones y destino exactos requieren revisión humana.
4. Revisar manualmente contenido y destino antes de cada archivo; `01`, `02`,
   `03` son etapas separadas, DDL causa commit implícito y un fallo puede dejar
   objetos parciales. Detener ante cualquier error, no repetir ciegamente ni
   borrar datos; documentar diagnóstico y solicitar decisión de recuperación.
5. Aprovisionar cuentas de forma humana, separada y autorizada, sin contraseñas
   predeterminadas ni secretos en scripts o salida. No se entrega comando de alta
   de personal: su procedimiento seguro y auditoría aún requieren diseño y
   aprobación; no pegar hashes o contraseñas en cliente, historial o evidencias.
6. Revisar y aprobar permisos antes de aplicar plantillas. Examinar SHOW GRANTS,
   roles activos y obligatorios, PROXY, grants globales, acceso indirecto y
   pruebas positivas y negativas desde ambas identidades. La ausencia de GRANT
   en este archivo no revoca permisos previos. No promover resultados simulados.

Los bloqueos de `003`, `004` y del ejecutor histórico no cambian. El código de
login aislado necesita SQL y permisos verificables, proveedor físico exclusivo,
control de concurrencia, reconciliación, reloj, integración de sesión/JWT y
pruebas reales autorizadas. No existe autorización para habilitar autenticación.
