# Transferencia RF-05: preparación, no operativa

Existe una vertical candidata de inicio en `transferencia.js` y `app.js`, probada
con dobles desde Gateway. Usa `intento_pago` y su clave idempotente mediante el
adaptador existente. El puerto de guardia de transferencia todavía no tiene
implementación real: `server.js` de Pagos no instancia la vertical y responde
503 aunque el flag de Gateway esté activado. No hay transferencia operativa.
`transferencia-reglas.js` contiene validadores y transiciones parciales. El
reemplazo tras rechazo solo podrá ejecutarse con pedido y reserva vigentes,
comprobados y protegidos de forma durable; una lectura previa no basta. La
aprobación requiere además verificación humana, guardia de reserva y sincronización
durable con Pedidos. Vencimiento o resultado incierto falla cerrado.

## Configuración bancaria candidata para interfaz

- `GET /api/pagos/configuracion-bancaria`: cliente autenticado o administrador;
  devuelve `{ configuracion: { banco, titular, tipoCuenta, numeroCuenta } }` solo
  si existe configuración protegida y verificable; en caso contrario 503.
- `PUT /api/pagos/configuracion-bancaria`: exclusivamente administrador, origen y
  CSRF válidos; recibe exactamente `{ banco, titular, tipoCuenta, numeroCuenta,
  motivo }` y devuelve configuración actualizada. `tipoCuenta` es `ahorros` o
  `corriente`; `numeroCuenta` es una cadena de 4 a 34 dígitos; banco y titular
  aceptan entre 1 y 100 caracteres. Motivo no vacío de hasta 255 caracteres.
  No incluir información bancaria ni secretos en el motivo ni registrar el cuerpo.

Las rutas están implementadas con flag `PAGOS_CONFIGURACION_BANCARIA_ENABLED`
apagado por defecto, independientes del flag de efectivo. Persisten datos cifrados
con AES-256-GCM y nonce aleatorio, y auditoría con actor y motivo en la misma
transacción. `PAGOS_CONFIGURACION_BANCARIA_KEY` requiere 32 bytes aleatorios en
hexadecimal, generados y custodiados fuera del repositorio. No usar el valor de
ejemplo. Perder o cambiar la clave impide leer los datos; no existe rotación ni
recuperación automática. Se requiere respaldo seguro de clave y base, HTTPS,
control de acceso al host y revisión de exposición de datos a clientes autenticados.

`sql/004-configuracion-bancaria.sql` es aditivo, no ejecutado ni verificado con
MySQL. Tras revisión y autorización humana, un DBA debe aplicar la migración y
conceder al usuario exclusivo de Pagos solo SELECT, INSERT y UPDATE de
`configuracion_bancaria` e INSERT de `auditoria_configuracion_bancaria`; revisar
además los privilegios existentes. No se crean usuarios ni se ejecuta SQL desde
la aplicación. Activar el flag no habilita el flujo de transferencia. La integración
de configuración solo está probada con dobles, no validada para producción.

## Bloqueos para habilitar

- Pedidos y la frontera de reservas solo admiten el flujo integrado de efectivo;
  Catálogo calcula 24 horas pero confirmar su reserva está limitado a efectivo.
- Faltan barrera y reconciliación de transferencia con actores distintos,
  exclusión frente a cancelación y expiración, persistencia y auditoría atómicas,
  comprobantes, migraciones aditivas revisadas y pruebas con MySQL autorizado.
- El adaptador local rechaza escritura en Windows y deshabilita validación integral
  en todas las plataformas. No habilitarlo por variable de entorno.
- Gateway solo permite reenviar el inicio con `PAGOS_TRANSFERENCIA_CANDIDATO=true`;
  por defecto está apagado y Pagos continúa cerrado incluso si se cambia el flag.
  Las demás rutas de transferencia siguen cerradas. No se habilitó ningún pago.

## Contrato de comprobantes pendiente

La carga deberá ser `multipart/form-data`, con un único campo `comprobante` de
hasta **10 MiB** (10 485 760 bytes), JPG, PNG o PDF. El servidor deberá validar
contenido y autorización del propietario, además de limitar el cuerpo durante la
lectura; el administrador será el único autorizado a descargarlo y revisarlo. No
existe todavía parser ni almacenamiento conectado; esta precisión no abre la ruta.

## Orden manual único para esta etapa (no ejecutar automáticamente)

**Ninguno de los comandos siguientes se ha ejecutado en esta tarea.** El DBA debe
obtener autorización humana separada, verificar el destino y un respaldo recuperable
antes de aplicar DDL o permisos. No se crean cuentas ni se cambian credenciales.

### 1. Preflight de solo lectura (CMD)

Desde `Backend`, ajustar la ruta del ejecutable si corresponde. `admin_local` es
el perfil existente documentado para el administrador local: comprobarlo antes de
usarlo, sin escribir su contraseña en comandos ni archivos del repositorio.

```cmd
set "MYSQL=C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe"
"%MYSQL%" --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SELECT VERSION(), @@port, CURRENT_USER(); SHOW DATABASES;"
"%MYSQL%" --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SHOW TABLES FROM basicmarket_pagos_mvp;"
```

Confirmar MySQL 8.4.13, puerto y servidor previstos. Si la base no existe, la
segunda consulta fallará: no es motivo para crearla sin autorización. Si existe,
inspeccionar sus tablas y restricciones antes de elegir el camino:

```cmd
"%MYSQL%" --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 -e "SHOW CREATE TABLE basicmarket_pagos_mvp.intento_pago; SHOW CREATE TABLE basicmarket_pagos_mvp.auditoria_pago;"
```

### 2. Esquema y migraciones, solo tras autorización

- **Base nueva:** revisar y aplicar `pagos\sql\001-candidato.sql` una sola vez.
  **Base existente:** no repetir 001 ni borrar datos; comprobar definición y
  colisiones. Aplicar `pagos\sql\003-efectivo-candidato.sql` solo si la versión
  anterior de 001 no admitía `pagado`, tras revisar los CHECK existentes.

  Los comandos alternativos siguientes requieren la revisión indicada; no se
  ejecutan ambos por defecto:

```cmd
"%MYSQL%" --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\001-candidato.sql
"%MYSQL%" --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\003-efectivo-candidato.sql
```
- Para configuración bancaria, comprobar si **ambas** tablas de 004 ya existen.
  Si ya están instaladas, comparar su definición y no repetir 004. Si hay una
  instalación parcial o divergente, detenerse y pedir revisión del DBA. Solo para
  una instalación sin esas tablas, tras revisar el archivo y obtener autorización:

```cmd
"%MYSQL%" --login-path=admin_local --protocol=TCP --host=127.0.0.1 --port=3307 < pagos\sql\004-configuracion-bancaria.sql
```

Esta etapa no añade migraciones de transferencia ni implementa comprobantes. Las
guardias de efectivo de Pedidos y Catálogo se tratan según
`MIGRACION-EFECTIVO.md`; no repetir las ya aplicadas ni confundirlas con una
guardia de transferencia.

### 3. Permisos, solo tras autorización

Revisar `pagos\sql\002-permisos-candidato.sql` y los privilegios efectivos antes
de aplicarlo; el usuario y host incluidos allí son ejemplos que el DBA debe
verificar y adaptar a la cuenta **existente y exclusiva de Pagos**. No usar la
cuenta de otro servicio. Para 004 se requieren únicamente SELECT, INSERT y UPDATE
en `configuracion_bancaria` e INSERT en `auditoria_configuracion_bancaria`.
Los siguientes marcadores **no son cuentas reales**: sustituirlos manualmente
solo después de verificar usuario y host; no ejecutarlos tal como están.

```sql
SHOW GRANTS FOR '<USUARIO_PAGOS_EXISTENTE>'@'<HOST_VERIFICADO>';
GRANT SELECT, INSERT, UPDATE ON basicmarket_pagos_mvp.configuracion_bancaria TO '<USUARIO_PAGOS_EXISTENTE>'@'<HOST_VERIFICADO>';
GRANT INSERT ON basicmarket_pagos_mvp.auditoria_configuracion_bancaria TO '<USUARIO_PAGOS_EXISTENTE>'@'<HOST_VERIFICADO>';
SHOW GRANTS FOR '<USUARIO_PAGOS_EXISTENTE>'@'<HOST_VERIFICADO>';
```

No conceder DDL ni privilegios generales por comodidad; verificar también
privilegios heredados o globales. Estos GRANT no habilitan transferencia.

### 4. Variables y directorio privado en Windows

Tomar los nombres de `.env.example`; mantener por defecto:

```cmd
set "PAGOS_TRANSFERENCIA_CANDIDATO=false"
set "PAGOS_CONFIGURACION_BANCARIA_ENABLED=false"
```

Son variables solo de la sesión CMD, no modifican `.env`. El flag de
transferencia solo controla el proxy. Las credenciales y la clave bancaria se
custodian fuera del repositorio; no introducir valores reales en estos comandos.

Un administrador debe elegir un directorio privado fuera del repositorio y de
rutas servidas, y revisar su ACL, ancestros, herencia, grupos y permisos efectivos.
Inspección de solo lectura desde CMD, sustituyendo la ruta por la elegida:

```cmd
icacls "C:\ruta\privada\comprobantes"
powershell -NoProfile -Command "Get-Acl -LiteralPath 'C:\ruta\privada\comprobantes' | Format-List Owner,Group,AreAccessRulesProtected,Sddl; (Get-Acl -LiteralPath 'C:\ruta\privada\comprobantes').Access | Format-Table IdentityReference,FileSystemRights,AccessControlType,IsInherited"
```

Repetir la inspección en cada directorio antecesor. **Esta revisión no prueba
automáticamente la seguridad ni habilita el adaptador**: actualmente rechaza
Windows y carece de validación integral. No hay variable de entorno que lo active.
Antes de habilitar en el futuro faltan guardias, expiración, reconciliación,
almacenamiento seguro, validación de contenido y pruebas de concurrencia y
recuperación en un entorno autorizado.
