"""Herramientas aisladas de preparación; no autorizan ni ejecutan migraciones.

Una igualdad literal no demuestra equivalencia semántica ni visibilidad completa.
Los valores esperados y los SHA-256 deben proceder de revisión independiente.
"""
import hashlib
import json
from pathlib import Path
import re


ROOT = Path(__file__).resolve().parent
ARCHIVOS = {
    'guardia': 'guardia.sql',
    'manifiesto': 'manifiesto-esquema-rf01.json',
    'manifiesto_estructurado': 'manifiesto-estructurado-rf01.json',
    '000': 'migraciones/000-registro.sql',
    '001': 'migraciones/001-esquema.sql',
    '002': 'migraciones/002-roles.sql',
}


def leer_archivos_verificados(hashes_aprobados, raiz=ROOT):
    """Devuelve los mismos bytes leídos y verificados, no rutas para releer."""
    if type(hashes_aprobados) is not dict or set(hashes_aprobados) != set(ARCHIVOS):
        raise ValueError('Se requieren los seis hashes externos')
    raiz = Path(raiz).resolve(strict=True)
    contenido = {}
    for nombre, relativo in ARCHIVOS.items():
        esperado = hashes_aprobados[nombre]
        if type(esperado) is not str or not re.fullmatch(r'[0-9a-f]{64}', esperado):
            raise ValueError('Hash externo inválido')
        ruta = raiz / relativo
        # No seguir enlaces en ningún componente ni aceptar escapes del directorio.
        actual = raiz
        for componente in Path(relativo).parts:
            actual = actual / componente
            if actual.is_symlink():
                raise ValueError('Enlace no permitido')
        if not ruta.resolve(strict=True).is_relative_to(raiz) or not ruta.is_file():
            raise ValueError('Archivo no permitido')
        datos = ruta.read_bytes()
        if hashlib.sha256(datos).hexdigest() != esperado:
            raise ValueError('Archivo distinto al aprobado: ' + nombre)
        contenido[nombre] = datos
    return contenido


def verificar_archivos(hashes_aprobados, raiz=ROOT):
    """Diagnóstico histórico: no es autorización ni habilita una relectura."""
    leer_archivos_verificados(hashes_aprobados, raiz)
    return True


def _sin_duplicados(pares):
    resultado = {}
    for clave, valor in pares:
        if clave in resultado:
            raise ValueError('Clave JSON duplicada')
        resultado[clave] = valor
    return resultado


_TABLAS = frozenset(('versiones_esquema', 'roles', 'usuarios', 'credenciales',
                     'verificaciones_email', 'envios_verificacion', 'sesiones',
                     'renovaciones_sesion', 'recuperaciones_contrasena',
                     'envios_recuperacion', 'auditoria_autenticacion'))


def comparar_estructurado(observado, identidad, hashes_aprobados, raiz=ROOT):
    """Diagnóstico parcial y fail-closed; nunca acredita ni autoriza migración.

    Compara solo subconjuntos explícitos, sin inferir equivalencia semántica.
    CHECK, defaults implícitos y tipos no reconocidos permanecen no verificados.
    Los hashes son aprobaciones externas explícitas, no calculadas aquí como
    expectativas. Se analiza el mismo buffer cuyo hash fue verificado.
    """
    archivos = leer_archivos_verificados(hashes_aprobados, raiz)
    try:
        manifiesto = json.loads(archivos['manifiesto_estructurado'].decode('utf-8'),
                                object_pairs_hook=_sin_duplicados)
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError('Manifiesto estructurado inválido') from exc
    if (type(manifiesto) is not dict or
            set(manifiesto) != {'estado', 'autorizado', 'advertencia', 'sha256_fuentes', 'tablas', 'roles'} or
            manifiesto['estado'] != 'candidato_estructurado_fuente_no_autorizado' or
            manifiesto['autorizado'] is not False or
            manifiesto['sha256_fuentes'] != {
                '000-registro.sql': hashes_aprobados['000'],
                '001-esquema.sql': hashes_aprobados['001'],
                '002-roles.sql': hashes_aprobados['002']}):
        raise ValueError('Manifiesto o hashes de fuentes incompatibles')
    tablas = manifiesto['tablas']
    if type(tablas) is not dict or set(tablas) != _TABLAS:
        raise ValueError('Tablas del manifiesto incompletas')
    if type(observado) is not dict:
        raise ValueError('Evidencia incompleta')
    # Reutiliza la validación de identidad, forma y procedencia. La comparación
    # consigo misma NO prueba autenticidad ni completitud de la evidencia.
    try:
        comparar_evidencia(observado, {'inventario': observado['inventario'],
                                      'definiciones': observado['definiciones']}, identidad)
        inventario = observado['inventario']
        for categoria in ('tablas', 'columnas', 'indices'):
            if any(type(fila) is not dict for fila in inventario[categoria]):
                raise ValueError('Fila inválida')
        esperadas_tablas = set()
        esperadas_columnas = set()
        esperados_indices = set()
        esperados_tipos = set()
        esperados_charset = set()
        esperados_extra = set()
        esperados_defaults = set()
        esperados_checks = set()
        esperadas_fk = set()
        esperadas_reglas_fk = set()
        for nombre, tabla in tablas.items():
            if type(tabla) is not dict or set(tabla) != {'migracion', 'motor', 'cotejamiento', 'columnas', 'indices', 'checks', 'foraneas'}:
                raise ValueError('Tabla del manifiesto incompleta')
            if tabla['motor'] != 'InnoDB' or any(type(tabla[k]) is not list for k in ('columnas', 'indices', 'checks', 'foraneas')):
                raise ValueError('Definición de tabla inválida')
            if not tabla['columnas'] or not tabla['indices']:
                raise ValueError('Definición de tabla incompleta')
            esperadas_tablas.add((nombre, 'BASE TABLE', tabla['motor']))
            for posicion, columna in enumerate(tabla['columnas'], 1):
                if type(columna) is not dict or type(columna.get('nombre')) is not str or type(columna.get('nullable')) is not bool:
                    raise ValueError('Columna del manifiesto incompleta')
                esperadas_columnas.add((nombre, columna['nombre'], posicion, 'YES' if columna['nullable'] else 'NO'))
                tipo = columna['tipo_fuente']
                if type(tipo) is not str or type(columna['auto_increment']) is not bool:
                    raise ValueError('Propiedad de columna inválida')
                # Sin literales ni alias: solo la grafía exacta de estos tipos.
                if re.fullmatch(r'(?:VARCHAR|CHAR|BINARY)\([1-9][0-9]*\)|DATETIME\(6\)|(?:SMALLINT|BIGINT|TINYINT) UNSIGNED', tipo):
                    esperados_tipos.add((nombre, columna['nombre'], tipo.lower()))
                charset, collation = columna['charset_declarado'], columna['cotejamiento_declarado']
                if (charset is None) != (collation is None):
                    raise ValueError('Cotejamiento declarado incompleto')
                if charset is not None:
                    if type(charset) is not str or type(collation) is not str or not charset or not collation:
                        raise ValueError('Cotejamiento declarado inválido')
                    esperados_charset.add((nombre, columna['nombre'], charset, collation))
                esperados_extra.add((nombre, columna['nombre'], 'auto_increment' if columna['auto_increment'] else ''))
                if columna['default_declarado'] == '0':
                    esperados_defaults.add((nombre, columna['nombre'], '0'))
                elif columna['default_declarado'] not in (None, 'TRUE'):
                    raise ValueError('Default declarado desconocido')
            for indice in tabla['indices']:
                if (type(indice) is not dict or type(indice.get('nombre')) is not str or
                        indice.get('tipo') not in ('PRIMARY', 'UNIQUE', 'KEY') or
                        type(indice.get('columnas')) is not list or not indice['columnas'] or
                        any(type(c) is not str or not c for c in indice['columnas'])):
                    raise ValueError('Índice del manifiesto incompleto')
                for posicion, columna in enumerate(indice['columnas'], 1):
                    esperados_indices.add((nombre, indice['nombre'], 1 if indice['tipo'] == 'KEY' else 0, posicion, columna))
            for check in tabla['checks']:
                if type(check) is not dict or type(check.get('nombre')) is not str or not check['nombre']:
                    raise ValueError('CHECK del manifiesto inválido')
                if check['nombre'] in esperados_checks:
                    raise ValueError('CHECK duplicado')
                esperados_checks.add(check['nombre'])
            for fk in tabla['foraneas']:
                if (type(fk) is not dict or type(fk.get('nombre')) is not str or not fk['nombre'] or
                        type(fk.get('tabla_referenciada')) is not str or not fk['tabla_referenciada'] or
                        type(fk.get('columnas')) is not list or type(fk.get('columnas_referenciadas')) is not list or
                        not fk['columnas'] or len(fk['columnas']) != len(fk['columnas_referenciadas']) or
                        any(type(c) is not str or not c for c in fk['columnas'] + fk['columnas_referenciadas']) or
                        fk.get('on_delete') != 'RESTRICT' or fk.get('on_update') != 'RESTRICT'):
                    raise ValueError('Foránea del manifiesto inválida')
                for posicion, (origen, destino) in enumerate(zip(fk['columnas'], fk['columnas_referenciadas']), 1):
                    registro = (nombre, fk['nombre'], origen, posicion, identidad['base'], fk['tabla_referenciada'], destino)
                    if registro in esperadas_fk:
                        raise ValueError('Foránea duplicada')
                    esperadas_fk.add(registro)
                regla = (nombre, fk['nombre'], fk['tabla_referenciada'], 'RESTRICT', 'RESTRICT')
                if regla in esperadas_reglas_fk:
                    raise ValueError('Regla foránea duplicada')
                esperadas_reglas_fk.add(regla)
        def filas(categoria, campos):
            salida = []
            for fila in inventario[categoria]:
                if any(c not in fila for c in campos):
                    raise ValueError('Metadato incompleto')
                valores = tuple(fila[c] for c in campos)
                if any(type(v) not in (str, int) for v in valores):
                    raise ValueError('Metadato inválido')
                salida.append(valores)
            if len(salida) != len(set(salida)):
                raise ValueError('Metadato duplicado')
            return set(salida)
        tablas_observadas = filas('tablas', ('TABLE_NAME', 'TABLE_TYPE', 'ENGINE'))
        columnas_observadas = filas('columnas', ('TABLE_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION', 'IS_NULLABLE'))
        indices_observados = filas('indices', ('TABLE_NAME', 'INDEX_NAME', 'NON_UNIQUE', 'SEQ_IN_INDEX', 'COLUMN_NAME'))
        columnas_por_nombre = {(f['TABLE_NAME'], f['COLUMN_NAME']): f for f in inventario['columnas']}
        if len(columnas_por_nombre) != len(inventario['columnas']):
            raise ValueError('Columna duplicada')
        for f in inventario['columnas']:
            for campo in ('COLUMN_TYPE', 'CHARACTER_SET_NAME', 'COLLATION_NAME', 'EXTRA', 'COLUMN_DEFAULT', 'GENERATION_EXPRESSION'):
                if campo not in f:
                    raise ValueError('Metadato de columna incompleto')
            if (type(f['COLUMN_TYPE']) is not str or not f['COLUMN_TYPE'] or type(f['EXTRA']) is not str or
                    type(f['GENERATION_EXPRESSION']) is not str or
                    any(f[c] is not None and type(f[c]) is not str for c in ('CHARACTER_SET_NAME', 'COLLATION_NAME', 'COLUMN_DEFAULT'))):
                raise ValueError('Metadato de columna inválido')
        def comparar_columnas(esperadas, campos):
            return all((fila := columnas_por_nombre.get((tabla, columna))) is not None and
                       tuple(fila[campo] for campo in campos) == valores
                       for tabla, columna, *valores_lista in esperadas
                       for valores in [tuple(valores_lista)])
        checks_observados = filas('checks', ('CONSTRAINT_NAME', 'CHECK_CLAUSE'))
        if any(type(nombre) is not str or not nombre or type(clausula) is not str or not clausula.strip()
               for nombre, clausula in checks_observados):
            raise ValueError('CHECK observado inválido')
        nombres_checks = {nombre for nombre, _ in checks_observados}
        if len(nombres_checks) != len(checks_observados):
            raise ValueError('CHECK observado duplicado')
        foraneas_observadas = set()
        for f in inventario['foraneas']:
            campos = ('TABLE_NAME', 'CONSTRAINT_NAME', 'COLUMN_NAME', 'ORDINAL_POSITION',
                      'REFERENCED_TABLE_SCHEMA', 'REFERENCED_TABLE_NAME', 'REFERENCED_COLUMN_NAME')
            if type(f) is not dict or any(c not in f for c in campos):
                raise ValueError('Foránea observada incompleta')
            valores = tuple(f[c] for c in campos)
            if valores[5] is None:
                if valores[4] is not None or valores[6] is not None:
                    raise ValueError('Referencia incompleta')
                continue  # KEY_COLUMN_USAGE incluye claves no foráneas.
            if (any(type(v) is not str or not v for i, v in enumerate(valores) if i != 3) or
                    type(valores[3]) is not int or valores[3] < 1 or valores in foraneas_observadas):
                raise ValueError('Foránea observada inválida o duplicada')
            foraneas_observadas.add(valores)
        reglas_observadas = filas('referencias', ('TABLE_NAME', 'CONSTRAINT_NAME', 'REFERENCED_TABLE_NAME', 'DELETE_RULE', 'UPDATE_RULE'))
    except (KeyError, TypeError) as exc:
        raise ValueError('Evidencia o manifiesto incompleto') from exc
    parciales = {'tablas_motor': tablas_observadas == esperadas_tablas,
                  'columnas_orden_nulabilidad': columnas_observadas == esperadas_columnas,
                  'indices_columnas_orden_unicidad': indices_observados == esperados_indices,
                  'tipos_grafia_reconocida': comparar_columnas(esperados_tipos, ('COLUMN_TYPE',)),
                  'charset_declarado': comparar_columnas(esperados_charset, ('CHARACTER_SET_NAME', 'COLLATION_NAME')),
                  'extra_literal': comparar_columnas(esperados_extra, ('EXTRA',)),
                  'sin_expresiones_generadas_literal': all(f['GENERATION_EXPRESSION'] == '' for f in inventario['columnas']),
                  'default_cero_literal': comparar_columnas(esperados_defaults, ('COLUMN_DEFAULT',)),
                  'checks_solo_nombres': nombres_checks == esperados_checks,
                  'foraneas_columnas_y_reglas': foraneas_observadas == esperadas_fk and reglas_observadas == esperadas_reglas_fk}
    return {'comparaciones_parciales': parciales, 'coincide_completamente': False,
            'autoriza': False, 'resultado': 'rechazado',
            'no_verificado': ['tipos', 'defaults', 'auto_increment', 'charset_y_cotejamiento',
                              'propiedades_adicionales_indices', 'checks', 'foraneas', 'restricciones',
                              'roles_y_versiones', 'definiciones_y_objetos',
                              'visibilidad_y_consistencia', 'ddl_concurrente']}


def comparar_evidencia(observado, esperado, identidad):
    """Comparación literal diagnóstica de la salida completa del recolector.

    El resultado jamás constituye autorización. No normaliza CHECK, DDL ni
    versiones, pues sus equivalencias no se han demostrado en MySQL.
    """
    campos = {'inicio', 'fin', 'inventario', 'definiciones', 'visibilidad_acreditada'}
    if type(observado) is not dict or set(observado) != campos:
        raise ValueError('Evidencia incompleta')
    if type(esperado) is not dict or set(esperado) != {'inventario', 'definiciones'}:
        raise ValueError('Expectativas incompletas')
    claves = {'uuid', 'puerto', 'version', 'base', 'identidad'}
    if type(identidad) is not dict or set(identidad) != claves:
        raise ValueError('Identidad esperada incompleta')
    for extremo in ('inicio', 'fin'):
        dato = observado[extremo]
        if type(dato) is not dict or set(dato) != claves | {'conexion', 'instante'}:
            raise ValueError('Identidad observada incompleta')
        if any(type(dato[k]) is not type(identidad[k]) or dato[k] != identidad[k] for k in claves):
            raise ValueError('Identidad alterada')
        if type(dato['conexion']) is not int or dato['conexion'] <= 0 or not dato['instante']:
            raise ValueError('Procedencia incompleta')
    if observado['inicio']['conexion'] != observado['fin']['conexion']:
        raise ValueError('Conexión alterada')
    categorias = {'tablas', 'columnas', 'indices', 'restricciones', 'foraneas',
                  'referencias', 'checks', 'triggers', 'rutinas', 'eventos'}
    for inventario in (esperado['inventario'], observado['inventario']):
        if type(inventario) is not dict or set(inventario) != categorias:
            raise ValueError('Inventario incompleto')
        if any(type(v) is not list for v in inventario.values()):
            raise ValueError('Inventario inválido')
    for definiciones in (esperado['definiciones'], observado['definiciones']):
        if type(definiciones) is not dict or set(definiciones) != {'tablas', 'triggers', 'rutinas'}:
            raise ValueError('Definiciones incompletas')
        if any(type(v) is not dict for v in definiciones.values()):
            raise ValueError('Definiciones inválidas')
    if observado['visibilidad_acreditada'] is not False:
        raise ValueError('Procedencia de visibilidad incompatible con el recolector')
    return {'coincide_literalmente': observado['inventario'] == esperado['inventario'] and
            observado['definiciones'] == esperado['definiciones'],
            'autoriza': False, 'motivo': 'Visibilidad y consistencia no acreditadas'}
