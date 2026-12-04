# Casos de guardia y ejecutor: preparados, no ejecutados en MySQL

**NO EJECUTAR.** Catálogo de diseño; ejecutor deshabilitado. El centinela debe
ser etiqueta sintética en consulta de solo lectura, sin crear ni modificar objetos.

Requieren autorización separada, instancia aislada, servidor y cliente MySQL
8.4 verificados, cuenta de prueba y exclusión operativa. Nunca hacerlos en la
base histórica ni en producción. Probar primero con una operación centinela
inofensiva independiente, sin crear ni borrar objetos; inspeccionar que no se
alcance tras un fallo. No lanzar `guardia.sql` mediante `SOURCE` interactivo.

En cada caso repetir desde conexión nueva, con valores correctos procedentes
de canal independiente salvo la variable indicada. No escribir credenciales ni
valores reales en evidencia. Resultado esperado: el lote termina con error antes
del centinela, excepto en el primer caso. Verificar el código de salida y que el
cliente no continúa tras PREPARE fallido; repetir ante error SQL intermedio y
desconexión, sin reconexión automática. DDL parcial puede persistir.

| Caso | Cambio aislado | Resultado |
|---|---|---|
| válido | base, usuario con host, UUID, puerto, versión y fase correctos | guardia pasa |
| nulo | cada uno de los seis campos en NULL, individualmente | falla |
| vacío | cada campo de texto vacío o solo espacios | falla |
| distinto | cada campo de identidad/UUID/puerto/versión modificado | falla |
| sin base | conexión sin base por defecto (`DATABASE()` NULL) | falla |
| fase | fase vacía, desconocida, o fase/base incompatibles | falla |
| versión | versión no 8.4 o motor distinto | falla |
| 000 | tabla, vista, rutina, trigger o evento inesperado | falla por estado visible |
| 001 | registro ausente, extra, fallido, hash distinto o tabla de dominio previa | falla |
| 002 | 001 no aplicada/hash incorrecto, 002 no en progreso/hash incorrecto, rol previo o tabla faltante | falla |
| 002 | error después del INSERT o comprobación de ROW_COUNT fallida | no COMMIT; confirmar rollback humano |
| visibilidad | cuenta no ve todos los metadatos | detener: conteo visible no demuestra ausencia |

Los tests Python solo comprueban construcción de texto y rechazo local, no estos
resultados SQL, ni la autenticidad del servidor, ni el comportamiento de mysql.

## Evidencia y desconexión — NO EJECUTAR

| Escenario futuro | Evidencia esperada, no observada |
|---|---|
| Guardia válida | Centinela una vez y salida exitosa; distinguir resultado de texto reflejado de entrada. |
| Campo nulo/vacío/alterado o base no seleccionada | Salida de error y centinela ausente; valores esperados por canal independiente. |
| Error antes, durante y después de guardia | Código no exitoso y centinela ausente; registrar etapa sin entradas sensibles. |
| Desconexión antes de guardia o antes de centinela | Sin reconexión automática ni centinela; estado incierto si hubo operaciones previas. |
| Desconexión durante o después de COMMIT | No inferir rollback ni repetir; auditor reconcilia incluso posible commit exitoso. |
| `--force` o reconexión en configuración | Rechazo local futuro; no activar opciones peligrosas en prueba real. |
| Guardia modificada/hash no aprobado | El constructor local rechaza la discrepancia; integración y detención del cliente real no se han ensayado. |
| 002 con roles existentes, incluso los cuatro correctos | Debe detener y conservar roles; barrera solo existe en prototipo, no en 002 aislado. |

Por caso: cliente y configuración aprobados, nueva sesión aislada, ventana
exclusiva, auditor y fase/base/UUID independientes; registrar código de salida y
presencia del centinela sin SQL, secretos ni trazas crudas. Su ausencia sola no
prueba que se alcanzó guardia; comparar control positivo y ubicación de fallo.
Confirmar terminación del cliente exacto únicamente tras autorización separada.
Visibilidad parcial, TOCTOU y DDL parcialmente confirmado siguen siendo riesgos.
