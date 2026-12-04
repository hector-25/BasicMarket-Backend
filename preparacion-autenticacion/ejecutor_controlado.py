"""Prototipo de ejecución por lotes: NO EJECUTAR sin revisión y autorización.

Solo biblioteca estándar. No acepta SQL, opciones mysql ni contraseñas por CLI.
"""
import configparser
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import uuid as uuid_lib

ROOT = Path(__file__).resolve().parent
FILES = {'000': '000-registro.sql', '001': '001-esquema.sql', '002': '002-roles.sql'}
BASES = {'migracion_final': 'basicmarket_autenticacion',
         'prueba_aislada': 'basicmarket_auth_permisos_aislada'}
TABLES = ('versiones_esquema', 'roles', 'usuarios', 'credenciales',
          'verificaciones_email', 'envios_verificacion', 'sesiones',
          'renovaciones_sesion', 'recuperaciones_contrasena',
          'envios_recuperacion', 'auditoria_autenticacion')

# Diseño aislado: 003 no es aplicable; 004 depende de 002, no de 003.
NO_APLICABLE = frozenset({'003'})
ROLES_004 = frozenset({'cliente', 'cajero', 'repartidor', 'administrador'})


def _keys(value, expected):
    if type(value) is not dict or set(value) != set(expected):
        raise ValueError('Entrada incompleta o con campos adicionales')


def validar_precondiciones_004(autorizacion, observado):
    """Comparar evidencia suministrada, sin E/S; no habilita ni ejecuta SQL.

    El inventario aprobado debe venir de revisión independiente y abarcar las
    definiciones completas de cada tabla, no solamente nombres o conteos.
    Esta función no puede acreditar procedencia ni completitud de la evidencia.
    """
    campos = ('base', 'identidad', 'uuid', 'puerto', 'version', 'checksums', 'inventario')
    _keys(autorizacion, campos)
    _keys(observado, campos + ('versiones', 'roles', 'objetos_adicionales'))
    if autorizacion['base'] != 'basicmarket_auth_sesiones_aislada':
        raise ValueError('Destino no autorizado')
    identidad = autorizacion['identidad']
    if not isinstance(identidad, str) or not re.fullmatch(r'[^@\s]+@[^@\s]+', identidad):
        raise ValueError('Identidad usuario@host requerida')
    u = autorizacion['uuid']
    try:
        if not isinstance(u, str) or str(uuid_lib.UUID(u)) != u:
            raise ValueError('UUID no canónico')
    except (ValueError, AttributeError):
        raise ValueError('UUID autorizado inválido') from None
    if type(autorizacion['puerto']) is not int or autorizacion['puerto'] != 3307 or autorizacion['version'] != '8.4.13':
        raise ValueError('Motor o puerto incompatible')
    for key in ('base', 'identidad', 'uuid', 'puerto', 'version'):
        if type(observado[key]) is not type(autorizacion[key]) or observado[key] != autorizacion[key]:
            raise ValueError('Identidad observada incompatible')
    hashes = autorizacion['checksums']
    _keys(hashes, ('000', '001', '002'))
    _keys(observado['checksums'], ('000', '001', '002'))
    for etapa in hashes:
        if not isinstance(hashes[etapa], str) or not re.fullmatch(r'[0-9a-f]{64}', hashes[etapa]) or observado['checksums'][etapa] != hashes[etapa]:
            raise ValueError('Checksum incompatible')
    # 000 inicializa el registro: su ausencia no debe inventar una aplicación.
    # Si aparece una fila, solo se acepta aplicada y con el hash aprobado.
    if type(observado['versiones']) is not dict or set(observado['versiones']) not in ({'001', '002'}, {'000', '001', '002'}):
        raise ValueError('Registro de versiones incompatible')
    for etapa, registro in observado['versiones'].items():
        _keys(registro, ('estado', 'checksum'))
        if registro != {'estado': 'aplicada', 'checksum': hashes[etapa]}:
            raise ValueError('Registro de versión incompatible')
    for inventario in (autorizacion['inventario'], observado['inventario']):
        _keys(inventario, TABLES)
        for tabla in TABLES:
            definicion = inventario[tabla]
            _keys(definicion, ('columnas', 'indices', 'foraneas', 'checks', 'motor', 'cotejamiento'))
            for campo in ('columnas', 'indices', 'foraneas', 'checks'):
                if type(definicion[campo]) is not dict or (campo in ('columnas', 'indices') and not definicion[campo]):
                    raise ValueError('Inventario incompleto')
                if any(not isinstance(k, str) or not k or not isinstance(v, str) or not v for k, v in definicion[campo].items()):
                    raise ValueError('Definición incompleta')
            if definicion['motor'] != 'InnoDB' or not isinstance(definicion['cotejamiento'], str) or not definicion['cotejamiento']:
                raise ValueError('Motor o cotejamiento inválido')
    if observado['inventario'] != autorizacion['inventario']:
        raise ValueError('Inventario incompatible')
    roles = observado['roles']
    if type(roles) is not list or len(roles) != 4 or any(type(r) is not str for r in roles) or frozenset(roles) != ROLES_004:
        raise ValueError('Roles incompatibles')
    if type(observado['objetos_adicionales']) is not list or observado['objetos_adicionales']:
        raise ValueError('Objetos adicionales o visibilidad incierta')
    return True


def literal(value):
    # Codificación hexadecimal evita depender de NO_BACKSLASH_ESCAPES y comillas.
    return "CONVERT(0x" + value.encode('utf-8').hex() + " USING utf8mb4)"


def require_text(label):
    value = input(label + ': ')
    if not value or value != value.strip() or any(ord(c) < 32 for c in value):
        raise ValueError('Valor ausente, vacío o con espacios externos/control')
    return value


def checked_config(path):
    # El archivo privado es externo al repositorio. Rechazar comandos de cliente,
    # inclusiones y opciones de reconexión/force incluso en archivos indirectos.
    if not path.is_absolute() or not path.is_file():
        raise ValueError('Archivo de opciones absoluto e existente requerido')
    if path.resolve().is_relative_to(ROOT.parent.parent.resolve()):
        raise ValueError('El archivo de opciones debe estar fuera del proyecto')
    text = path.read_text(encoding='utf-8')
    if '\x00' in text or re.search(r'^\s*!', text, re.MULTILINE):
        raise ValueError('No se permiten inclusiones en archivo de opciones')
    cfg = configparser.RawConfigParser(interpolation=None, strict=True)
    cfg.read_string(text)
    allowed = {'host', 'port', 'user', 'password', 'ssl-mode', 'ssl-ca'}
    if cfg.sections() != ['client'] or cfg.defaults() or set(cfg['client']) - allowed:
        raise ValueError('Solo se admite [client] con opciones permitidas')
    if not all(cfg['client'].get(k, '').strip() for k in ('host', 'port', 'user', 'ssl-mode')):
        raise ValueError('Faltan opciones de conexión')
    if cfg['client']['ssl-mode'].strip().upper() != 'VERIFY_IDENTITY' or not cfg['client'].get('ssl-ca', '').strip():
        raise ValueError('Se exige VERIFY_IDENTITY y CA en archivo privado')


def assertion(expression):
    return ("SET @bm_assert_sql = IF(COALESCE((" + expression + "),0), "
            "'DO 1', 'ESTADO INCOMPATIBLE DETENER');\n"
            "PREPARE bm_assert FROM @bm_assert_sql;\n"
            "EXECUTE bm_assert;\nDEALLOCATE PREPARE bm_assert;\n")


def build_batch(stage, phase, identity, uuid, port, version, approved_hash, previous_hash, source, guard, guard_hash):
    if stage not in FILES or phase not in BASES:
        raise ValueError('Etapa o fase inválida')
    if not all(isinstance(v, str) and v and v == v.strip() for v in (identity, uuid, version)):
        raise ValueError('Identidad, UUID y versión son obligatorios')
    try:
        uuid_valido = str(uuid_lib.UUID(uuid)) == uuid.lower()
    except (ValueError, AttributeError):
        uuid_valido = False
    if not uuid_valido or not re.fullmatch(r'8\.4\.\d+(?:[-.][A-Za-z0-9._-]+)?', version):
        raise ValueError('UUID o versión MySQL 8.4 inválida')
    if not isinstance(port, int) or not 1 <= port <= 65535:
        raise ValueError('Puerto inválido')
    if not re.fullmatch(r'[0-9a-f]{64}', approved_hash):
        raise ValueError('Hash aprobado inválido')
    if hashlib.sha256(source).hexdigest() != approved_hash:
        raise ValueError('El hash del archivo no coincide con el aprobado')
    if stage == '002' and not re.fullmatch(r'[0-9a-f]{64}', previous_hash or ''):
        raise ValueError('Hash aprobado de 001 obligatorio')
    if not isinstance(guard_hash, str) or not re.fullmatch(r'[0-9a-f]{64}', guard_hash):
        raise ValueError('Hash aprobado de guardia inválido')
    if not isinstance(guard, bytes) or hashlib.sha256(guard).hexdigest() != guard_hash:
        raise ValueError('El hash de guardia no coincide con el aprobado')
    sql = source.decode('utf-8')
    guard_text = guard.decode('utf-8')
    prefix = ''.join('SET @%s = %s;\n' % (name, literal(value)) for name, value in (
        ('base_esperada', BASES[phase]), ('usuario_esperado', identity),
        ('uuid_esperado', uuid), ('version_esperada', version), ('fase_esperada', phase)))
    prefix += 'SET @puerto_esperado = %d;\n' % port
    prefix += guard_text + '\n'
    prefix += assertion("@@SESSION.foreign_key_checks = 1 AND @@SESSION.unique_checks = 1 AND "
                        "@@SESSION.autocommit = 1 AND FIND_IN_SET('STRICT_TRANS_TABLES', @@SESSION.sql_mode) > 0")
    prefix += assertion("(SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE BINARY SCHEMA_NAME = BINARY DATABASE() "
                        "AND DEFAULT_CHARACTER_SET_NAME = 'utf8mb4' AND DEFAULT_COLLATION_NAME = 'utf8mb4_0900_bin') = 1")
    for table, column in (('ROUTINES', 'ROUTINE_SCHEMA'), ('EVENTS', 'EVENT_SCHEMA'), ('TRIGGERS', 'TRIGGER_SCHEMA')):
        prefix += assertion('(SELECT COUNT(*) FROM information_schema.%s WHERE %s = DATABASE()) = 0' % (table, column))
    names = () if stage == '000' else (('versiones_esquema',) if stage == '001' else TABLES)
    table_filter = ','.join(literal(n) for n in names) or "''"
    prefix += assertion("(SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()) = %d "
                        "AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() "
                        "AND TABLE_TYPE = 'BASE TABLE' AND ENGINE = 'InnoDB' AND TABLE_NAME IN (%s)) = %d"
                        % (len(names), table_filter, len(names)))
    if stage == '001':
        prefix += assertion("(SELECT COUNT(*) FROM versiones_esquema) = 1 AND "
                            "(SELECT COUNT(*) FROM versiones_esquema WHERE version='001' AND estado='en_progreso' "
                            "AND BINARY checksum_sha256 = BINARY %s) = 1" % literal(approved_hash))
    if stage == '002':
        prefix += assertion("(SELECT COUNT(*) FROM versiones_esquema) = 2 AND "
                            "(SELECT COUNT(*) FROM versiones_esquema WHERE version='001' AND estado='aplicada' "
                            "AND BINARY checksum_sha256 = BINARY %s) = 1 AND "
                            "(SELECT COUNT(*) FROM versiones_esquema WHERE version='002' AND estado='en_progreso' "
                            "AND BINARY checksum_sha256 = BINARY %s) = 1 AND (SELECT COUNT(*) FROM roles) = 0"
                            % (literal(previous_hash), literal(approved_hash)))
    prefix += "SET @bm_etapa = %s, @bm_guardia_conn = CONNECTION_ID();\n" % literal(stage)
    if stage != '002':
        return prefix + sql + '\n'
    suffix = assertion("(SELECT COUNT(*) FROM roles) = 4 AND (SELECT COUNT(*) FROM roles WHERE codigo IN "
                       "('cliente','cajero','repartidor','administrador')) = 4")
    suffix += ("UPDATE versiones_esquema SET estado='aplicada', finalizada_en=UTC_TIMESTAMP(6) "
               "WHERE version='002' AND estado='en_progreso' AND BINARY checksum_sha256 = BINARY %s;\n"
               "SET @bm_filas = ROW_COUNT();\n" % literal(approved_hash))
    suffix += assertion('@bm_filas = 1') + 'COMMIT;\n'
    return prefix + 'START TRANSACTION;\n' + sql + '\n' + suffix


def main():
    # Bloqueo deliberado: la comprobación de procedencia, ACL, configuración y
    # TOCTOU no está resuelta. La aprobación actual es exclusivamente de diseño.
    raise RuntimeError('Ejecución deshabilitada: pendiente revisión y autorización separada')
    if len(sys.argv) != 1:
        raise ValueError('No se aceptan argumentos')
    exe = Path(require_text('Ruta absoluta al cliente mysql confiable'))
    config = Path(require_text('Ruta absoluta del archivo privado de opciones'))
    if not exe.is_absolute() or not exe.is_file():
        raise ValueError('Cliente mysql no encontrado')
    checked_config(config)
    stage = require_text('Etapa: 000, 001 o 002')
    phase = require_text('Fase: migracion_final o prueba_aislada')
    identity = require_text('CURRENT_USER esperado desde canal independiente')
    uuid = require_text('UUID esperado desde canal independiente')
    port = int(require_text('Puerto esperado desde canal independiente'))
    version = require_text('VERSION exacta esperada desde canal independiente')
    approved_hash = require_text('SHA-256 aprobado del archivo de etapa')
    previous_hash = require_text('SHA-256 aprobado de 001') if stage == '002' else None
    if stage not in FILES or phase not in BASES:
        raise ValueError('Etapa o fase inválida')
    source = (ROOT / 'migraciones' / FILES[stage]).read_bytes()
    guard = (ROOT / 'guardia.sql').read_bytes()
    guard_hash = require_text('SHA-256 aprobado de guardia')
    batch = build_batch(stage, phase, identity, uuid, port, version, approved_hash, previous_hash, source, guard, guard_hash)
    if require_text('Confirmación humana explícita: escribir AUTORIZADO') != 'AUTORIZADO':
        raise ValueError('Sin confirmación')
    # --defaults-file va primero; no leer .mylogin.cnf ni aceptar --force/reconnect.
    args = [str(exe), '--defaults-file=' + str(config), '--no-login-paths', '--batch', '--binary-mode',
            '--skip-force', '--skip-reconnect', '--default-character-set=utf8mb4',
            '--database=' + BASES[phase]]
    result = subprocess.run(args, input=batch.encode('utf-8'), check=False)
    if result.returncode:
        raise RuntimeError('Fallo o desconexión: detener, no reintentar; inspección humana requerida')
    print('Lote terminado. La validación y cierre humano siguen siendo obligatorios.')


if __name__ == '__main__':
    try:
        main()
    except configparser.Error:
        print('DETENIDO: archivo de opciones inválido', file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError, RuntimeError) as exc:
        print('DETENIDO:', str(exc), file=sys.stderr)
        sys.exit(1)
