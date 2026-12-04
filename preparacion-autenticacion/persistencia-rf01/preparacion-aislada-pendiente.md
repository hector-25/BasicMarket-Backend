# Preparación RF-01: no ejecutar

Esta guía no autoriza conexión, SQL, creación de cuentas, migraciones ni borrado.
El ejecutor mantiene su `main` deshabilitado y 003 sigue bloqueada. El candidato
004 está comentado y contiene pseudocódigo: no es una migración ejecutable.

## Proveedor y composición

`exclusive-physical-provider.js` es un prototipo con driver inyectado, no conectado
al servidor. El driver futuro debe abrir una conexión física nueva sin pool ni
reconexión, configurar UTC y aislamiento acordado y verificar estado por un método
validado para MySQL 8.4.13. Una respuesta verdadera del adaptador es solo una
afirmación; no demuestra ausencia de una transacción previa ni identidad física.
El proveedor destruye al devolver y ante fallos, pero no puede garantizar que un
driver defectuoso destruya realmente la conexión. Verificar semántica, simultaneidad,
timeout y ausencia de reconexión antes de integrarlo. No usar el proveedor de pool
anterior para estas transacciones.

El `session-manager` anterior consume y emite renovaciones en operaciones separadas
y está identificado como legacy no apto para login ni renovación reales. La composición
aislada `auth-composition.js` comprueba identidad de fábrica de login y rotación y
rechaza componentes legacy, copias y opciones adicionales; siempre responde cerrado
y no invoca los prototipos. No está conectada a HTTP. Las marcas privadas verifican
procedencia, no la seguridad de las dependencias inyectadas ni la atomicidad real;
otro código puede omitir la composición. Antes de integrar, imponerla en el único
punto de composición real, revisar dependencias y añadir pruebas de integración y
protección frente a sustituciones. No habilitar mientras esas condiciones no se cumplan.

Una respuesta incierta de COMMIT no demuestra ni éxito ni rollback. No reintentar
ciegamente ni entregar credenciales. Si la reserva expira durante COMMIT también
puede quedar sesión persistida sin credenciales entregadas. Hace falta identificar
de forma durable la operación, definir y aprobar una reconciliación con lectura
autoritativa y revocación idempotente, y probar fallos de esa revocación; hasta
entonces negar acceso y mantener login cerrado. Ninguna revocación fallida es una
garantía de que la sesión haya quedado revocada.

## Guardia y ejecutor: propuesta, no cambio operativo

Antes de habilitar 004, diseñar una guardia que exija 002 por identidad y checksum
correctos, verifique ausencia de colisión y estado parcial de 004, sin exigir ni
alterar 003. No tratar 003 ausente como aprobación de su contenido. Una interrupción
DDL puede dejar objetos parciales por commits implícitos: detenerse y recuperar bajo
procedimiento humano, no reejecutar automáticamente. Incorporar pruebas estáticas
y de MySQL aislado de dependencias, checksums, colisiones y fallo a mitad de DDL.
No modificar FILES ni habilitar main hasta aprobación y validación independientes.

Revisión concreta previa: 004 no está en `FILES` y la base aislada de este manual
no está en `BASES`; el guardia actual exige ausencia de rutinas, eventos y triggers,
y el constructor exige el conjunto exacto de tablas anterior. Una 004 futura con
triggers y tablas nuevas requiere precondiciones y poscondiciones específicas por
etapa, no quitar controles globalmente. Comprobar una única 002 aplicada y su
checksum aprobado; registrar 004 en progreso con checksum propio, sin modificar ni
exigir 003; rechazar 004 aplicada, en progreso, checksum distinto y objetos parciales.
Verificar origen y hash del lote y guardia sin TOCTOU, conexión única, identidad,
esquema, UUID y puerto, sin reconexión ni continuación tras error. DDL puede confirmar
implícitamente: no prometer rollback ni reanudar ante caída. Exigir revisión de ACL,
pruebas estáticas y posteriormente pruebas autorizadas sobre servidor aislado, antes
de considerar cambios de `FILES`, `BASES` o `main`. El plan no es código operativo.

## Manual futuro paso a paso, sujeto a autorización adicional

1. Revisar este documento, la matriz de permisos, el candidato 004, los contratos y
   las limitaciones anteriores; aprobar versiones exactas y recuperación antes de operar.
2. Identificar de forma independiente MySQL 8.4.13 en `127.0.0.1:3307`, su UUID,
   propietario y aislamiento; comprobar que `basicmarket_auth_sesiones_aislada` y
   las identidades nuevas no existen. Parar ante cualquier discrepancia.
3. Definir respaldo, ventana aislada, custodios y punto de parada. Nunca reutilizar
   una base anterior ni facilitar credenciales en chat, archivos, historial o logs.
4. Con autorización explícita posterior, operador humano crea el esquema aislado y
   cuentas distintas de migración, aplicación, auditoría y mantenimiento; introduce
   secretos de forma privada en terminal protegida. Validar concesiones efectivas,
   hosts y ausencia de privilegios globales; no proporcionar privilegios de más.
5. Solo tras revisión y autorización separada aplicar 000, 001, 002 y candidato 004
   ya convertido y aprobado; 003 permanece bloqueada. Comprobar checksums y objetos,
   y detenerse ante estado parcial. No existe aquí un comando aprobado para aplicarlos.
6. Preparar usuarios, roles, hashes bcrypt e IP exclusivamente sintéticos con custodio
   y mecanismo autorizados; no registrar hashes ni secretos. Corroborar UTC y aislamiento.
7. Ejecutar manualmente PS-01 a PS-36 de `plan-pruebas-reales.md` solo cuando exista
   implementación aprobada para cada caso. Registrar versión, identidad no sensible,
   evidencia, resultado y desviaciones; casos aún no implementados quedan bloqueados.
8. Ensayar en particular pérdida de respuesta de COMMIT, expiración durante COMMIT,
   reinicio, carrera de renovación y fallo de revocación. No interpretar ausencia de
   token como prueba de ausencia de sesión; reconciliación requiere política aprobada.
9. Ante errores, detenerse y escalar; no ampliar permisos ni limpiar automáticamente.
   Conservar objetos y evidencias hasta autorización específica de limpieza.

Los 36 casos son objetivos futuros, no resultados. En particular PS-20, PS-23 y
PS-31 no pueden garantizar ausencia de estado persistido ante COMMIT incierto o
expiración durante COMMIT; deben registrar y resolver explícitamente esa incertidumbre.

## Ejemplos de inspección propuestos — NO EJECUTAR

Son referencias para revisión humana posterior, **no comandos aprobados**. Antes de
conectar, obtener autorización específica, comprobar binario/servidor de forma
independiente y proteger la terminal y su salida. La cuenta de inspección debe ser
separada y limitada; el marcador se sustituye privadamente por su nombre aprobado.
No pasar contraseña en la línea de comandos: el cliente la solicita de forma privada.
No activar registros de sesión ni compartir salida que contenga información sensible.

```text
NO EJECUTAR — ejemplo de conexión, sin contraseña en argumentos:
mysql --no-defaults --skip-reconnect --host=127.0.0.1 --port=3307 --user=<CUENTA_INSPECCION> --password

NO EJECUTAR — inspección de identidad y servidor en la sesión anterior:
SELECT VERSION(), @@port, @@server_uuid, CURRENT_USER(), DATABASE();

NO EJECUTAR — comprobar existencia, sin crear ni seleccionar el esquema:
SELECT SCHEMA_NAME FROM information_schema.SCHEMATA
 WHERE SCHEMA_NAME = 'basicmarket_auth_sesiones_aislada';
```

Una respuesta vacía solo refleja lo visible para esa cuenta; verificar la ausencia
con un operador autorizado y por canal independiente. `CURRENT_USER()` y UUID deben
coincidir con la aprobación; detenerse si no coinciden. No hay comandos aprobados de
creación, GRANT, migración o fixtures: nombres de cuentas, hosts, privilegios y método
de carga deben revisarse antes, con identidades separadas. Los fixtures serán únicamente
usuarios y roles sintéticos, credenciales generadas en privado, hashes bcrypt sintéticos
y direcciones de prueba; nunca copiar datos reales ni volcarlos en evidencia. El
registro de resultados de PS-01 a PS-36 no debe contener secretos ni hashes completos.
