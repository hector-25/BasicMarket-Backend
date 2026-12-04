# RF-01: inventario manual para operador — NO EJECUTAR

Este documento reúne referencias de CMD y SQL, no autoriza ninguna conexión,
instalación, ejecución, migración ni cambio de cuentas. No hay una secuencia
de despliegue aprobada. No usar bases existentes ni datos reales para ensayos.
La aplicación y emisión permanecen cerradas; el registro preparado solo prueba
un puerto simulado, no ejecuta una transacción de registro real.

## CMD e identidad

Tras aprobación específica de entorno, responsable, recuperación y cada paso,
un operador podrá comprobar integridad de archivos con el ejemplo **no ejecutar**
`certutil -hashfile "RUTA_REVISADA" SHA256`, cotejando hashes aprobados fuera de
banda. Para el cliente y el protocolo de identidad, TLS, contraseñas interactivas,
conexiones exclusivas y los casos de bloqueo y COMMIT incierto, consultar
`GUIA-D1-PENDIENTE.md`, secciones «Lista futura» y «Protocolo futuro».
No introducir contraseñas en línea de comandos, variables, archivos, logs o evidencia.

## Inventario SQL candidato, aislado y no autorizado

* `consulta-versiones.sql`, `inspeccion.sql` y `guardia.sql`: inspecciones y
  guardias candidatas; requieren revisión independiente antes de cualquier uso.
* `migraciones/000-registro.sql`, `001-esquema.sql`, `002-roles.sql`: fuentes
  históricas con precondiciones; no aplicarlas directamente. DDL puede confirmar
  implícitamente y dejar estado parcial. La comparación es diagnóstica, no autoriza.
* `migraciones/003-procedimiento-borrador.sql`: pseudocódigo bloqueado, no aplicable.
  `004-intentos-propuesta.sql`: propuesta comentada, fuera del ejecutor. No tocar
  ni añadir estos archivos al ejecutor. Ver `FASE-B-PENDIENTES.md` y `RUNBOOK.md`.
* `pruebas-transacciones/01-preparacion-borrador.sql` y `02-diagnostico-borrador.sql`,
  `pruebas/permitidas.sql` y `denegadas.sql`: solo candidatos de ensayo. Ninguno
  acredita seguridad sin aprobación, revisión de destino y ejecución independiente.

## Identidad limitada y alta inicial de personal

No se proporciona GRANT aplicable: DML directo sobre `usuarios.rol_id` permite
crear personal; un filtro en Node no lo impide frente a SQL arbitrario. El diseño
debe separar identidad de aplicación, propietario de rutina y aprovisionador;
negar INSERT/UPDATE directo de roles y usuarios al usuario público y conceder
únicamente la capacidad de invocar un procedimiento de alta de cliente que fije
el rol dentro de la base. El diseño de transacción propiedad de Node y los
permisos de bloqueo aún requieren reconciliación y prueba; 003 no los resuelve.
Ver `persistencia-rf01/matriz-permisos.md`. Validar GRANT efectivos, roles
heredados, SQL dinámico, definers, acceso indirecto, restricciones y pruebas
negativas bajo la identidad real antes de habilitar. No confundir intención con
garantía demostrada.

El bootstrap de personal requiere procedimiento humano separado y aprobado, con
identidad privilegiada temporal, responsables identificados, control de doble
revisión, auditoría y transferencia de credenciales por canal privado. No usar
cuentas predeterminadas ni escribir contraseñas o hashes en scripts o evidencia.
Definir y probar la provisión segura y revocación de esa identidad antes de usarla.

## Condiciones pendientes

Esquema, permisos, aislamiento, reloj, bloqueo, concurrencia, recuperación de
COMMIT incierto, auditoría, control por IP/cuenta, simulación de códigos y entrega,
rotación, revocación y RBAC requieren implementación y pruebas integrales reales
autorizadas. No existen rutas aprobadas para recuperación. No enviar mensajes
reales ni mostrar códigos en logs, respuestas o documentación.

`development-codes.js` es una simulación aislada de un solo proceso que exige
`NODE_ENV=development` también al usarla. No tiene transporte ni expone el código;
solo las pruebas inyectan un generador determinista. En memoria simula verificación,
bcrypt y cambio de versión de sesión al recuperar. Esa versión no está conectada
al gestor de sesiones y no revoca ninguna sesión real. Los límites por correo y
tipo son locales, se pierden al reiniciar y no cubren IP ni coordinación entre
instancias; no satisfacen la política completa ni deben habilitarse vía HTTP.
El Map de cuentas y reloj son dependencias confiables de la simulación, no una
frontera de seguridad ni una transacción durable. No usar con datos reales.

`gateway/rbac-preparation.js` es middleware no montado que consulta un puerto
inyectado por solicitud. Solo es tan confiable como dicho puerto; no acredita
JWT, revocación ni autorización en producción. Consultar el contrato raíz RF-01
para rutas propuestas; solo login está montado y sigue cerrado con 503 para datos válidos.
