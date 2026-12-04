"""Adquisición preparada, no conectada al ejecutor ni autorizada para uso real.

El cursor inyectado debe devolver filas como diccionarios y admitir parámetros
DB-API con %s. No crea conexiones. La visibilidad y consistencia de metadatos
requieren verificación independiente: ninguna salida autoriza una migración.
"""
import datetime
import decimal
import re
import uuid


class EvidenciaIncompleta(ValueError):
    """El inventario no puede considerarse utilizable."""


_IDENTIFICADOR = re.compile(r'[A-Za-z_][A-Za-z0-9_]{0,63}\Z', re.ASCII)
_BASE = 'basicmarket_auth_sesiones_aislada'
_IDENTIDAD_SQL = ("SELECT @@server_uuid AS uuid, @@port AS puerto, VERSION() AS version, "
                  "DATABASE() AS base, CURRENT_USER() AS identidad, "
                  "CONNECTION_ID() AS conexion, UTC_TIMESTAMP(6) AS instante")
_CONSULTAS = {
    'tablas': ('TABLES', 'TABLE_SCHEMA'),
    'columnas': ('COLUMNS', 'TABLE_SCHEMA'),
    'indices': ('STATISTICS', 'TABLE_SCHEMA'),
    'restricciones': ('TABLE_CONSTRAINTS', 'CONSTRAINT_SCHEMA'),
    'foraneas': ('KEY_COLUMN_USAGE', 'CONSTRAINT_SCHEMA'),
    'referencias': ('REFERENTIAL_CONSTRAINTS', 'CONSTRAINT_SCHEMA'),
    'checks': ('CHECK_CONSTRAINTS', 'CONSTRAINT_SCHEMA'),
    'triggers': ('TRIGGERS', 'TRIGGER_SCHEMA'),
    'rutinas': ('ROUTINES', 'ROUTINE_SCHEMA'),
    'eventos': ('EVENTS', 'EVENT_SCHEMA'),
}

# Solo atributos descriptivos estables: STATISTICS.CARDINALITY y demás
# estadísticas dinámicas no forman parte de la evidencia de esquema.
_CAMPOS = {
    'tablas': 'TABLE_NAME, TABLE_TYPE, ENGINE, TABLE_COLLATION',
    'columnas': ('TABLE_NAME, COLUMN_NAME, ORDINAL_POSITION, COLUMN_DEFAULT, IS_NULLABLE, '
                 'DATA_TYPE, COLUMN_TYPE, CHARACTER_SET_NAME, COLLATION_NAME, EXTRA, '
                 'GENERATION_EXPRESSION'),
    'indices': ('TABLE_NAME, INDEX_NAME, NON_UNIQUE, SEQ_IN_INDEX, COLUMN_NAME, '
                'COLLATION, SUB_PART, INDEX_TYPE, IS_VISIBLE, EXPRESSION'),
    'restricciones': 'TABLE_NAME, CONSTRAINT_NAME, CONSTRAINT_TYPE, ENFORCED',
    'foraneas': ('TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, ORDINAL_POSITION, '
                 'POSITION_IN_UNIQUE_CONSTRAINT, REFERENCED_TABLE_SCHEMA, '
                 'REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME'),
    'referencias': ('TABLE_NAME, CONSTRAINT_NAME, UNIQUE_CONSTRAINT_SCHEMA, '
                    'UNIQUE_CONSTRAINT_NAME, MATCH_OPTION, UPDATE_RULE, DELETE_RULE, '
                    'REFERENCED_TABLE_NAME'),
    'checks': 'CONSTRAINT_NAME, CHECK_CLAUSE',
    'triggers': ('TRIGGER_NAME, EVENT_MANIPULATION, EVENT_OBJECT_TABLE, ACTION_ORDER, '
                 'ACTION_STATEMENT, ACTION_ORIENTATION, ACTION_TIMING, DEFINER, SQL_MODE'),
    'rutinas': ('ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, ROUTINE_DEFINITION, '
                'SQL_DATA_ACCESS, IS_DETERMINISTIC, SECURITY_TYPE, DEFINER, SQL_MODE'),
    'eventos': ('EVENT_NAME, DEFINER, EVENT_BODY, EVENT_DEFINITION, EVENT_TYPE, '
                'EXECUTE_AT, INTERVAL_VALUE, INTERVAL_FIELD, STARTS, ENDS, STATUS, '
                'ON_COMPLETION, SQL_MODE, TIME_ZONE'),
}


def _valor(valor):
    if valor is None or isinstance(valor, (str, int, bool)):
        return valor
    if isinstance(valor, bytes):
        return {'bytes_hex': valor.hex()}
    if isinstance(valor, (datetime.datetime, datetime.date, datetime.time)):
        return valor.isoformat()
    if isinstance(valor, (decimal.Decimal, datetime.timedelta)):
        return str(valor)
    raise EvidenciaIncompleta('Tipo de metadato no soportado')


def _filas(cursor, sql, parametros=()):
    try:
        cursor.execute(sql, parametros)
        filas = cursor.fetchall()
    except Exception as exc:
        raise EvidenciaIncompleta('Consulta de metadatos fallida') from exc
    if not isinstance(filas, (tuple, list)):
        raise EvidenciaIncompleta('Resultado no es una lista de filas')
    resultado = []
    for fila in filas:
        if not isinstance(fila, dict) or not fila or any(not isinstance(k, str) for k in fila):
            raise EvidenciaIncompleta('Se requieren filas nombradas no vacías')
        resultado.append({k: _valor(v) for k, v in sorted(fila.items())})
    return sorted(resultado, key=lambda f: repr(sorted(f.items())))


def _identidad(cursor, autorizado):
    filas = _filas(cursor, _IDENTIDAD_SQL)
    campos = {'uuid', 'puerto', 'version', 'base', 'identidad', 'conexion', 'instante'}
    if len(filas) != 1 or set(filas[0]) != campos:
        raise EvidenciaIncompleta('Identidad incompleta')
    actual = filas[0]
    for campo in ('uuid', 'puerto', 'version', 'base', 'identidad'):
        if type(actual[campo]) is not type(autorizado[campo]) or actual[campo] != autorizado[campo]:
            raise EvidenciaIncompleta('Identidad no autorizada')
    if type(actual['conexion']) is not int or actual['conexion'] <= 0 or not actual['instante']:
        raise EvidenciaIncompleta('Procedencia incompleta')
    return actual


def _nombre(nombre, permitidos):
    if not isinstance(nombre, str) or not _IDENTIFICADOR.fullmatch(nombre) or nombre not in permitidos:
        raise EvidenciaIncompleta('Identificador no permitido')
    return '`' + nombre + '`'


def _show(cursor, tipo, base, nombre, permitidos):
    # Los identificadores no admiten parámetros: solo literales de lista aprobada.
    sql = 'SHOW CREATE ' + tipo + ' ' + _nombre(base, {_BASE}) + '.' + _nombre(nombre, permitidos)
    filas = _filas(cursor, sql)
    if len(filas) != 1:
        raise EvidenciaIncompleta('SHOW CREATE incompleto')
    claves = [k for k in filas[0] if k.lower().startswith('create ')]
    if len(claves) != 1 or not isinstance(filas[0][claves[0]], str) or not filas[0][claves[0]].strip():
        raise EvidenciaIncompleta('Definición SHOW CREATE no visible')
    return filas[0]


def recolectar_metadatos(cursor, autorizado, tablas_esperadas, triggers_permitidos=(), rutinas_permitidas=()):
    """Recoge evidencia con una conexión ya abierta por un proveedor futuro.

    No verifica privilegios ni impide DDL concurrente; incluso con éxito devuelve
    visibilidad_acreditada=False. El llamante no debe usarlo como autorización.
    """
    if not isinstance(autorizado, dict) or set(autorizado) != {'uuid', 'puerto', 'version', 'base', 'identidad'}:
        raise EvidenciaIncompleta('Autorización incompleta')
    if autorizado['base'] != _BASE or autorizado['puerto'] != 3307 or autorizado['version'] != '8.4.13':
        raise EvidenciaIncompleta('Destino no autorizado')
    try:
        if (not isinstance(autorizado['uuid'], str) or
                str(uuid.UUID(autorizado['uuid'])) != autorizado['uuid'] or
                not isinstance(autorizado['identidad'], str) or
                not re.fullmatch(r'[^@\s]+@[^@\s]+', autorizado['identidad']) or
                type(autorizado['puerto']) is not int):
            raise ValueError('Identidad inválida')
    except (ValueError, AttributeError):
        raise EvidenciaIncompleta('Autorización inválida') from None
    tablas = frozenset(tablas_esperadas)
    triggers = frozenset(triggers_permitidos)
    rutinas = frozenset(rutinas_permitidas)
    if not tablas or 'versiones_esquema' not in tablas:
        raise EvidenciaIncompleta('Lista de tablas incompleta')
    for nombre in tablas | triggers | rutinas:
        _nombre(nombre, tablas | triggers | rutinas)
    inicio = _identidad(cursor, autorizado)
    inventario = {nombre: _filas(cursor, 'SELECT ' + _CAMPOS[nombre] + ' FROM information_schema.' + tabla +
                                ' WHERE ' + columna + ' = %s', (_BASE,))
                  for nombre, (tabla, columna) in _CONSULTAS.items()}
    try:
        nombres_tablas = {fila['TABLE_NAME'] for fila in inventario['tablas']}
        if (nombres_tablas != tablas or len(inventario['tablas']) != len(tablas) or
                any(fila['TABLE_TYPE'] != 'BASE TABLE' or not fila['ENGINE'] or not fila['TABLE_COLLATION']
                    for fila in inventario['tablas'])):
            raise EvidenciaIncompleta('Inventario de tablas incompatible')
        for nombre in tablas:
            if not any(f['TABLE_NAME'] == nombre for f in inventario['columnas']):
                raise EvidenciaIncompleta('Columnas no visibles')
            if not any(f['TABLE_NAME'] == nombre for f in inventario['indices']):
                raise EvidenciaIncompleta('Índices no visibles')
        if {f['TRIGGER_NAME'] for f in inventario['triggers']} != triggers:
            raise EvidenciaIncompleta('Triggers incompatibles')
        if {f['ROUTINE_NAME'] for f in inventario['rutinas']} != rutinas:
            raise EvidenciaIncompleta('Rutinas incompatibles')
        if inventario['eventos']:
            raise EvidenciaIncompleta('Eventos inesperados')
        definiciones = {'tablas': {n: _show(cursor, 'TABLE', _BASE, n, tablas) for n in sorted(tablas)},
                        'triggers': {n: _show(cursor, 'TRIGGER', _BASE, n, triggers) for n in sorted(triggers)},
                        'rutinas': {f['ROUTINE_NAME']: _show(cursor, f['ROUTINE_TYPE'], _BASE, f['ROUTINE_NAME'], rutinas)
                                    for f in inventario['rutinas'] if f['ROUTINE_TYPE'] in ('PROCEDURE', 'FUNCTION')}}
        if set(definiciones['rutinas']) != rutinas:
            raise EvidenciaIncompleta('Tipo de rutina desconocido')
    except KeyError as exc:
        raise EvidenciaIncompleta('Metadatos incompletos') from exc
    fin = _identidad(cursor, autorizado)
    if any(inicio[k] != fin[k] for k in ('uuid', 'puerto', 'version', 'base', 'identidad', 'conexion')):
        raise EvidenciaIncompleta('La procedencia cambió durante la recolección')
    return {'inicio': inicio, 'fin': fin, 'inventario': inventario,
            'definiciones': definiciones, 'visibilidad_acreditada': False}
