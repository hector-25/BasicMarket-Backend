"""Generador puntual de las tres fuentes fijadas; no es un analizador SQL general.

No conecta ni ejecuta SQL. Un cambio de cualquier byte detiene la generación y
requiere revisión humana de las fuentes, del generador y de sus expectativas.
"""
import hashlib
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
FUENTES = {
    '000-registro.sql': 'd5d6d4818a1fe9cf9782b4b9f337bb1ead596b585a665c9547d2d9d763175b22',
    '001-esquema.sql': '663b06ec49eeddae3e28b2b4df8d105ee239b43da6b6a0a2154eec9040a68f82',
    '002-roles.sql': '3e94812c9c0a6b85f62f8fa575bb10b12acaea271b06d80d13022550922534b3',
}
TABLAS = ('versiones_esquema', 'roles', 'usuarios', 'credenciales',
          'verificaciones_email', 'envios_verificacion', 'sesiones',
          'renovaciones_sesion', 'recuperaciones_contrasena',
          'envios_recuperacion', 'auditoria_autenticacion')


def dividir(texto):
    """Separar comas de primer nivel en el subconjunto literal de estas fuentes."""
    partes, inicio, nivel, citado = [], 0, 0, False
    for pos, char in enumerate(texto):
        if char == "'":
            citado = not citado
        elif not citado:
            if char == '(':
                nivel += 1
            elif char == ')':
                nivel -= 1
                if nivel < 0:
                    raise ValueError('Paréntesis inesperado')
            elif char == ',' and nivel == 0:
                partes.append(texto[inicio:pos].strip())
                inicio = pos + 1
    if citado or nivel:
        raise ValueError('Definición incompleta')
    partes.append(texto[inicio:].strip())
    if any(not p for p in partes):
        raise ValueError('Cláusula vacía')
    return partes


def construir(raiz=ROOT):
    fuentes = {}
    for nombre, esperado in FUENTES.items():
        contenido = (Path(raiz) / 'migraciones' / nombre).read_bytes()
        if hashlib.sha256(contenido).hexdigest() != esperado:
            raise ValueError('Fuente distinta; se requiere revisión: ' + nombre)
        fuentes[nombre] = contenido.decode('utf-8').replace('\r\n', '\n')
    tablas = {}
    for archivo in ('000-registro.sql', '001-esquema.sql'):
        bloques = re.findall(r'(?ms)^CREATE TABLE ([a-z_]+) \(\n(.*?)^\) ENGINE=InnoDB;', fuentes[archivo])
        if len(bloques) != (1 if archivo.startswith('000') else 10):
            raise ValueError('Bloques inesperados')
        for nombre, cuerpo in bloques:
            if nombre in tablas:
                raise ValueError('Tabla duplicada')
            tabla = {'migracion': archivo[:3], 'motor': 'InnoDB',
                     'cotejamiento': {'declarado': None, 'origen': 'heredado_del_esquema'},
                     'columnas': [], 'indices': [], 'checks': [], 'foraneas': []}
            for clausula in dividir(cuerpo):
                compacta = ' '.join(clausula.split())
                indice = re.fullmatch(r'(PRIMARY KEY|UNIQUE KEY [a-z_]+|KEY [a-z_]+) \(([^()]*)\)', compacta)
                fk = re.fullmatch(r'CONSTRAINT ([a-z_]+) FOREIGN KEY \(([^()]*)\) REFERENCES ([a-z_]+)\(([^()]*)\) ON DELETE (RESTRICT) ON UPDATE (RESTRICT)', compacta)
                check = re.fullmatch(r'CONSTRAINT ([a-z_]+) CHECK \((.*)\)', compacta)
                columna = re.fullmatch(r"([a-z_][a-z_0-9]*) (SMALLINT UNSIGNED|BIGINT UNSIGNED|TINYINT UNSIGNED|VARCHAR\(\d+\)|CHAR\(\d+\)|BINARY\(\d+\)|DATETIME\(6\)|BOOLEAN|ENUM\('en_progreso','aplicada','fallida'\))(?: CHARACTER SET (ascii) COLLATE (ascii_bin))? (NOT NULL|NULL)(?: DEFAULT (TRUE|0))?(?: (AUTO_INCREMENT))?", compacta)
                if indice:
                    cabecera = indice[1].split()
                    tabla['indices'].append({'nombre': 'PRIMARY' if cabecera[0] == 'PRIMARY' else cabecera[-1],
                        'tipo': 'PRIMARY' if cabecera[0] == 'PRIMARY' else ('UNIQUE' if cabecera[0] == 'UNIQUE' else 'KEY'),
                        'columnas': [x.strip() for x in indice[2].split(',')],
                        'orden_fuente': 'no_especificado', 'sql_fuente': clausula})
                elif fk:
                    tabla['foraneas'].append({'nombre': fk[1], 'columnas': [x.strip() for x in fk[2].split(',')],
                        'tabla_referenciada': fk[3], 'columnas_referenciadas': [x.strip() for x in fk[4].split(',')],
                        'on_delete': fk[5], 'on_update': fk[6], 'sql_fuente': clausula})
                elif check:
                    tabla['checks'].append({'nombre': check[1], 'expresion_fuente': check[2], 'sql_fuente': clausula})
                elif columna:
                    tabla['columnas'].append({'nombre': columna[1], 'tipo_fuente': columna[2],
                        'nullable': columna[5] == 'NULL', 'default_declarado': columna[6],
                        'auto_increment': bool(columna[7]), 'charset_declarado': columna[3],
                        'cotejamiento_declarado': columna[4], 'sql_fuente': clausula})
                else:
                    raise ValueError('Cláusula no reconocida en ' + nombre + ': ' + compacta)
            tablas[nombre] = tabla
    if tuple(tablas) != TABLAS:
        raise ValueError('Tablas inesperadas')
    roles_sql = "INSERT INTO roles (codigo) VALUES ('cliente'), ('cajero'), ('repartidor'), ('administrador');"
    if [line for line in fuentes['002-roles.sql'].splitlines() if line.startswith('INSERT ')] != [roles_sql]:
        raise ValueError('Roles inesperados')
    return {'estado': 'candidato_estructurado_fuente_no_autorizado', 'autorizado': False,
            'advertencia': 'Declaraciones fuente, no metadatos observados MySQL; defaults ausentes y cotejamientos heredados no se infieren. Requiere revisión independiente y ensayo real autorizado.',
            'sha256_fuentes': FUENTES.copy(), 'tablas': tablas,
            'roles': {'columna': 'codigo', 'valores': ['cliente', 'cajero', 'repartidor', 'administrador'], 'sql_fuente': roles_sql}}


if __name__ == '__main__':
    # Salida estándar: redirigir solo tras revisión; nunca escribe fuentes.
    print(json.dumps(construir(), ensure_ascii=False, indent=2))
