# Catálogo RF-02/RF-06: MVP local

Servicio `127.0.0.1:4002`; los clientes usan únicamente el Gateway. Solo se
habilita con `CATALOGO_ENABLED=true`, `NODE_ENV=development`, host MySQL
`127.0.0.1` y cuenta propia configurada. Se requiere `DB_USER` para comparar el
nombre configurado de la cuenta de Auth: sin él catálogo permanece cerrado.
Catálogo rechaza `root` y los nombres de `DB_USER`, `DB_REGISTRATION_USER` y
`DB_PROVISION_USER` si están configurados, sin distinguir mayúsculas; las
cuentas opcionales ausentes o vacías se omiten de la comparación. Revisar
`.env.example`; no compartir credenciales de Auth. Esta comparación no prueba
la identidad efectiva ni los permisos de MySQL: el DBA debe comprobar por
separado la cuenta efectiva y sus GRANT mínimos. `WEB_ORIGIN` debe contener los orígenes permitidos,
separados por comas: las escrituras rechazan origen ausente y exigen cookie
`bm_csrf` y cabecera `x-csrf-token` iguales. Las lecturas protegidas y todas
las escrituras verifican la sesión real contra el Gateway; fallan cerradas.

En desarrollo, la consola de Catálogo informa categorías y códigos sanitizados,
sin valores ni detalles SQL. `CONFIG` indica el bloqueo de composición;
`AUTH_OPCIONAL_VACIO` es informativo, no impide iniciar. `REPOSITORIO`
`NO_INICIALIZADO` confirma que no se creó el repositorio. `MYSQL` indica un
fallo de consulta o conexión con código permitido o `SIN_CODIGO`; `SESION`
indica fallos de la dependencia para rutas protegidas. Las respuestas HTTP
siguen siendo genéricas. Tras reiniciar Catálogo, probar la lectura pública de
categorías primero directamente y después por Gateway; no requiere sesión.

## Preparación manual (no ejecutada por el agente)

La secuencia CMD y las plantillas SQL de cuenta y permisos están en
`Backend/catalogo/COMANDOS-CMD.md`; requieren revisión y ejecución humana.

1. Respaldar, comprobar que la base no existe y revisar los SQL con un DBA.
   `001_esquema.sql` crea una base nueva y falla si ya existe: no es migración.
   Si ya existe una base anterior, no volver a ejecutar el archivo ni borrarla;
   preparar y aprobar por separado una migración no destructiva.
2. Con un administrador MySQL autorizado, abrir el cliente de forma interactiva
   y ejecutar `source catalogo/sql/001_esquema.sql;`. Opcionalmente, solo en
   demostración, ejecutar `source catalogo/sql/002_demo.sql;` desde `Backend/`.
   No pasar contraseñas en comandos ni registrar credenciales.
3. Aprovisionar una cuenta exclusiva local por el procedimiento aprobado y
   adaptar manualmente `003_permisos_candidatos.sql`. Sus GRANT están comentados;
   revisarlos y ejecutarlos únicamente con autorización. No se crea ninguna cuenta;
   no se conceden permisos sobre `favoritos` mientras la función esté cerrada.
   Los GRANT propuestos son por columnas según las consultas actuales, sin DELETE;
   revisar también privilegios heredados o globales existentes. Validar con el DBA
   en la versión MySQL utilizada si `SELECT ... FOR UPDATE` funciona con esos
   privilegios: no ampliarlos a ciegas ante un fallo. La propuesta no se ha
   comprobado en MySQL real.
4. Configurar variables locales privadas según `.env.example`. Iniciar Auth,
   Gateway y catálogo por separado con `npm run dev:auth`, `npm run dev:gateway`
   y `npm run dev:catalogo`. No exponer los puertos internos; HTTPS es obligatorio
   en despliegue, que requiere composición y revisión propias y no está habilitado.

Contrato: `contrato-RF-02-RF-06.md` en la raíz del proyecto. El esquema incluye
`reservado` para visibilidad y, desde el módulo 03, las tablas de reservas
(`reservas_stock`, `reservas_stock_items`, `reservas_stock_claims`,
`reservas_stock_historial`). Productos
incluye `registrado_en` y `actualizado_en`, mantenidas por MySQL; la fecha de
actualización automática cambia al modificarse valores de la fila de producto,
no por movimientos en la tabla de inventario. Estas fechas no alteran la
respuesta de producto del contrato. La tabla `favoritos` prepara únicamente
pares únicos de cliente y producto: no hay FK a la base de Auth ni verificación
de que el cliente exista. Los favoritos bajo el prefijo reservado
`/api/catalogo/favoritos` responden 503;
no existe todavía un contrato operativo para ellos. El histórico de
movimientos incluye actor, motivo y cantidad anterior/posterior en MySQL;
la auditoría de producto conserva valores anteriores y posteriores. Las
operaciones administrativas de catálogo no tienen motivo en el contrato, por
lo que su motivo se registra como nulo. El usuario de aplicación no tiene
`SELECT` sobre `auditoria` ni sobre el historial de reservas: su lectura requiere
un usuario de auditoría dedicado, pendiente antes de producción. El script demo crea arroz, leche y aceite
ficticios con precios de ejemplo y stock cero; omite auditoría y movimientos de
la carga inicial y no es para producción. El stock posterior debe registrarse
por la API con actor y motivo. Ejecutar solo en una base nueva: si ocurre un
error durante la carga, el operador debe interrumpirla y hacer ROLLBACK antes
del COMMIT; el script no gestiona automáticamente los errores del cliente SQL.

Las pruebas simuladas no sustituyen pruebas de transacciones, aislamiento,
permisos MySQL ni concurrencia con una base real. Un COMMIT con resultado
incierto puede haber persistido: no reintentar una mutación automáticamente.
Un fallo de BEGIN o de ROLLBACK también descarta la conexión en vez de
devolverla al pool; el estado transaccional real debe validarse con MySQL.
