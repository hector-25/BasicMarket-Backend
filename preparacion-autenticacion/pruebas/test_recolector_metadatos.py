"""Solo cursor simulado: no conecta ni ejecuta SQL en ningún motor."""
import copy
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('recolector', ROOT / 'recolector_metadatos.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

AUTORIZADO = {'uuid': '01234567-89ab-cdef-0123-456789abcdef', 'puerto': 3307,
              'version': '8.4.13', 'base': 'basicmarket_auth_sesiones_aislada',
              'identidad': 'cuenta@host'}


class CursorFalso:
    def __init__(self):
        self.llamadas = []
        self.identidades = 0
        self.cambio_conexion = False
        self.fallo = None
        self.inventario = {nombre: [] for nombre in mod._CONSULTAS}
        self.inventario['tablas'] = [{'TABLE_NAME': 'versiones_esquema', 'TABLE_TYPE': 'BASE TABLE',
                                     'ENGINE': 'InnoDB', 'TABLE_COLLATION': 'utf8mb4_0900_bin'}]
        self.inventario['columnas'] = [{'TABLE_NAME': 'versiones_esquema', 'COLUMN_NAME': 'version',
                                       'COLUMN_TYPE': 'varchar(32)'}]
        self.inventario['indices'] = [{'TABLE_NAME': 'versiones_esquema', 'INDEX_NAME': 'PRIMARY'}]
        self.ddl = 'CREATE TABLE versiones_esquema (version varchar(32))'

    def execute(self, sql, parametros):
        self.llamadas.append((sql, parametros))
        if self.fallo and self.fallo in sql:
            raise RuntimeError('sin privilegios')
        if sql == mod._IDENTIDAD_SQL:
            self.identidades += 1
            self.resultado = [dict(AUTORIZADO, conexion=2 if self.cambio_conexion and self.identidades > 1 else 1,
                                   instante='2026-01-01T00:00:00')]
        elif sql.startswith('SELECT ') and ' FROM information_schema.' in sql:
            nombre_sql = sql.split('information_schema.')[1].split()[0]
            nombre = next(k for k, v in mod._CONSULTAS.items() if v[0] == nombre_sql)
            self.resultado = copy.deepcopy(self.inventario[nombre])
        elif sql.startswith('SHOW CREATE TABLE '):
            self.resultado = [{'Table': 'versiones_esquema', 'Create Table': self.ddl}]
        else:
            raise AssertionError('Consulta inesperada: ' + sql)

    def fetchall(self):
        return self.resultado


class Recolector(unittest.TestCase):
    def setUp(self):
        self.cursor = CursorFalso()

    def recoger(self, tablas=('versiones_esquema',), autorizado=None):
        return mod.recolectar_metadatos(self.cursor, autorizado or AUTORIZADO, tablas)

    def test_adquisicion_y_parametros(self):
        evidencia = self.recoger()
        self.assertFalse(evidencia['visibilidad_acreditada'])
        self.assertEqual(evidencia['inicio']['conexion'], evidencia['fin']['conexion'])
        self.assertIn('CREATE TABLE', evidencia['definiciones']['tablas']['versiones_esquema']['Create Table'])
        for sql, params in self.cursor.llamadas:
            if 'information_schema.' in sql:
                self.assertEqual(params, (AUTORIZADO['base'],))
                self.assertIn('%s', sql)

    def test_consultas_explicitas_sin_estadisticas_variables(self):
        self.recoger()
        consultas = [sql for sql, _ in self.cursor.llamadas if 'information_schema.' in sql]
        self.assertEqual(len(consultas), len(mod._CONSULTAS))
        for sql in consultas:
            self.assertNotIn('SELECT *', sql)
            self.assertNotIn('CARDINALITY', sql)
            self.assertNotIn('TABLE_ROWS', sql)
            self.assertNotIn('AUTO_INCREMENT', sql)

    def test_inventario_incompleto(self):
        self.cursor.inventario['columnas'] = []
        with self.assertRaises(mod.EvidenciaIncompleta):
            self.recoger()

    def test_versiones_ausente_y_objeto_parcial(self):
        for tablas in ([], [{'TABLE_NAME': 'intentos_autenticacion', 'TABLE_TYPE': 'BASE TABLE'}]):
            self.cursor.inventario['tablas'] = tablas
            with self.subTest(tablas=tablas), self.assertRaises(mod.EvidenciaIncompleta):
                self.recoger()

    def test_conexion_alterada(self):
        self.cursor.cambio_conexion = True
        with self.assertRaises(mod.EvidenciaIncompleta):
            self.recoger()

    def test_ddl_no_visible_y_error_consulta(self):
        self.cursor.ddl = None
        with self.assertRaises(mod.EvidenciaIncompleta):
            self.recoger()
        self.cursor.fallo = 'information_schema.COLUMNS'
        with self.assertRaises(mod.EvidenciaIncompleta):
            self.recoger()

    def test_definicion_alterada_preservada_para_comparacion_externa(self):
        antes = self.recoger()['definiciones']
        self.cursor.ddl += ' ENGINE=MyISAM'
        despues = self.recoger()['definiciones']
        self.assertNotEqual(antes, despues)

    def test_identificadores_inseguros_y_destino_alterado(self):
        with self.assertRaises(mod.EvidenciaIncompleta):
            self.recoger(('versiones_esquema', 'x`;DROP_TABLE'))
        autorizado = dict(AUTORIZADO, puerto=3306)
        with self.assertRaises(mod.EvidenciaIncompleta):
            self.recoger(autorizado=autorizado)


if __name__ == '__main__':
    unittest.main()
