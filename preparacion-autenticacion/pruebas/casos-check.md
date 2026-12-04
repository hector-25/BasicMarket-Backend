# NO EJECUTAR — matriz de los 19 + 3 CHECK

Casos futuros aislados: para cada restricción preparar fila válida y otra que
viole exclusivamente esa restricción; verificar rechazo CHECK específico, no
error de FK, NOT NULL o tipo. Usar rollback y auditor independiente. Probar
también límites exactos, NULL admitido y modo estricto. Conteos estáticos no
demuestran ENFORCED ni semántica real; revisar definiciones en information_schema.

| CHECK de 001 | Caso negativo / frontera a revisar |
|---|---|
| ck_usuario_habilitado | 2 / 0 y 1 |
| ck_usuario_fechas | actualizado antes de creado / igualdad |
| ck_usuario_verificado | verificado antes de creado / NULL e igualdad |
| ck_verificacion_intentos | 6 / 5 |
| ck_verificacion_vigencia | expiración igual, anterior o mayor de 15 minutos / exactamente 15 |
| ck_verificacion_consumo | consumo anterior o igual a expiración / NULL y antes de expiración |
| ck_verificacion_invalidacion | invalidación anterior / NULL e igualdad |
| ck_verificacion_estado | consumido e invalidado simultáneamente / uno NULL |
| ck_sesion_vigencia | expiración anterior, igual o posterior a ocho horas / exactamente ocho |
| ck_sesion_revocacion | revocación anterior / NULL e igualdad |
| ck_renovacion_vigencia | expiración igual o anterior / posterior |
| ck_renovacion_uso | uso anterior a emisión / NULL e igualdad |
| ck_renovacion_revocacion | revocación anterior / NULL e igualdad |
| ck_renovacion_uso_vigente | uso igual o posterior a expiración / NULL y anterior |
| ck_recuperacion_intentos | 6 / 5 |
| ck_recuperacion_vigencia | expiración igual, anterior o mayor de 15 minutos / exactamente 15 |
| ck_recuperacion_consumo | consumo anterior o igual a expiración / NULL y antes de expiración |
| ck_recuperacion_invalidacion | invalidación anterior / NULL e igualdad |
| ck_recuperacion_estado | consumido e invalidado simultáneamente / uno NULL |

| CHECK de 000 | Caso negativo / frontera a revisar |
|---|---|
| ck_version_checksum | carácter no hexadecimal / 64 caracteres hexadecimales |
| ck_version_fechas | finalización antes de inicio / NULL e igualdad |
| ck_version_estado | en_progreso con fecha o aplicada/fallida sin fecha / combinaciones válidas |

También probar NULL y regex. TIMESTAMPADD cerca
del máximo DATETIME puede producir NULL/error y CHECK acepta UNKNOWN: ensayo
específico bajo SQL mode acordado, sin presumir rechazo. Los CHECK no garantizan
reloj actual, concurrencia, uso único ni permisos.

## Lista de control por restricción — NO EJECUTAR

- [ ] Cotejar nombres, expresiones y ENFORCED de los 19 + 3 con fuente aprobada;
  comprobar que no falten ni sobren restricciones.
- [ ] Caso positivo y violación aislada con FK, tipos, unicidad y demás CHECK
  satisfechos. Verificar error CHECK específico, no otro error.
- [ ] En fechas ensayar un microsegundo antes, igualdad y después; en ventanas,
  exactamente 15 minutos u ocho horas y un microsegundo a ambos lados.
- [ ] Fechas opcionales: NULL, igualdad, antes y después; distinguir UNKNOWN de
  NOT NULL. Estados combinados: ambas fechas NULL, solo una, y ambas presentes.
- [ ] Intentos: 0, 5, 6; valores negativos UNSIGNED por separado sin atribuir al
  CHECK errores de tipo. Habilitado: 0, 1 y 2.
- [ ] Checksum: 64 hexadecimales en ambos casos, longitud insuficiente/excesiva
  y carácter ajeno; revisar CHAR, padding y modo estricto. Para ENUM probar
  combinaciones válidas de estado y fecha e inválidos de tipo por separado.
- [ ] Extremos DATETIME y TIMESTAMPADD: observar NULL, warning o error sin asumir
  resultado; CHECK puede aceptar UNKNOWN. Confirmar versión y SQL mode.
- [ ] Registrar caso/código sin datos sensibles; rollback y auditor confirma
  ausencia de fixture y conservación de roles y versiones. Nunca usar datos reales.
