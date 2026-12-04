"""Comparaciones offline con evidencia sintética, sin ningún cursor real."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('comparacion_estructurada', ROOT / 'comparacion_preparada.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ComparacionEstructurada(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.raiz = Path(self.tmp.name)
        self.hashes = {}
        for clave, nombre in mod.ARCHIVOS.items():
            destino = self.raiz / nombre
            destino.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / nombre, destino)
            self.hashes[clave] = hashlib.sha256(destino.read_bytes()).hexdigest()
        self.manifiesto = json.loads((self.raiz / mod.ARCHIVOS['manifiesto_estructurado']).read_bytes())
        self.identidad = {'uuid': 'uuid-sintetico', 'puerto': 3307, 'version': '8.4.13',
                          'base': 'base_sintetica', 'identidad': 'cuenta@host'}
        extremo = dict(self.identidad, conexion=7, instante='instante')
        inventario = {k: [] for k in ('tablas', 'columnas', 'indices', 'restricciones',
                                      'foraneas', 'referencias', 'checks', 'triggers', 'rutinas', 'eventos')}
        for nombre, tabla in self.manifiesto['tablas'].items():
            inventario['tablas'].append({'TABLE_NAME': nombre, 'TABLE_TYPE': 'BASE TABLE', 'ENGINE': tabla['motor']})
            for pos, columna in enumerate(tabla['columnas'], 1):
                inventario['columnas'].append({'TABLE_NAME': nombre, 'COLUMN_NAME': columna['nombre'],
                    'ORDINAL_POSITION': pos, 'IS_NULLABLE': 'YES' if columna['nullable'] else 'NO',
                    'COLUMN_TYPE': columna['tipo_fuente'].lower(),
                    'CHARACTER_SET_NAME': columna['charset_declarado'],
                    'COLLATION_NAME': columna['cotejamiento_declarado'],
                    'EXTRA': 'auto_increment' if columna['auto_increment'] else '',
                    'COLUMN_DEFAULT': '0' if columna['default_declarado'] == '0' else None,
                    'GENERATION_EXPRESSION': ''})
            for indice in tabla['indices']:
                for pos, columna in enumerate(indice['columnas'], 1):
                    inventario['indices'].append({'TABLE_NAME': nombre, 'INDEX_NAME': indice['nombre'],
                        'NON_UNIQUE': 1 if indice['tipo'] == 'KEY' else 0,
                        'SEQ_IN_INDEX': pos, 'COLUMN_NAME': columna})
            for check in tabla['checks']:
                inventario['checks'].append({'CONSTRAINT_NAME': check['nombre'], 'CHECK_CLAUSE': check['expresion_fuente']})
            for fk in tabla['foraneas']:
                for pos, (columna, referencia) in enumerate(zip(fk['columnas'], fk['columnas_referenciadas']), 1):
                    inventario['foraneas'].append({'TABLE_NAME': nombre, 'CONSTRAINT_NAME': fk['nombre'],
                        'COLUMN_NAME': columna, 'ORDINAL_POSITION': pos, 'REFERENCED_TABLE_SCHEMA': self.identidad['base'],
                        'REFERENCED_TABLE_NAME': fk['tabla_referenciada'], 'REFERENCED_COLUMN_NAME': referencia})
                inventario['referencias'].append({'TABLE_NAME': nombre, 'CONSTRAINT_NAME': fk['nombre'],
                    'REFERENCED_TABLE_NAME': fk['tabla_referenciada'], 'DELETE_RULE': fk['on_delete'], 'UPDATE_RULE': fk['on_update']})
        self.evidencia = {'inicio': extremo.copy(), 'fin': extremo.copy(), 'inventario': inventario,
                          'definiciones': {'tablas': {}, 'triggers': {}, 'rutinas': {}},
                          'visibilidad_acreditada': False}

    def comparar(self, evidencia=None, hashes=None):
        return mod.comparar_estructurado(evidencia if evidencia is not None else self.evidencia,
                                        self.identidad, hashes if hashes is not None else self.hashes, self.raiz)

    def test_parcial_coincidente_rechaza_sin_autorizar(self):
        resultado = self.comparar()
        self.assertTrue(all(resultado['comparaciones_parciales'].values()))
        self.assertFalse(resultado['coincide_completamente'])
        self.assertFalse(resultado['autoriza'])
        self.assertEqual(resultado['resultado'], 'rechazado')
        self.assertIn('checks', resultado['no_verificado'])
        self.assertIn('roles_y_versiones', resultado['no_verificado'])

    def test_cambios_parciales_y_faltantes_rechazan(self):
        for categoria, campo, valor in (('tablas', 'ENGINE', 'MyISAM'),
                                        ('columnas', 'IS_NULLABLE', 'distinto'),
                                        ('indices', 'SEQ_IN_INDEX', 900)):
            evidencia = copy.deepcopy(self.evidencia)
            evidencia['inventario'][categoria][0][campo] = valor
            resultado = self.comparar(evidencia)
            self.assertFalse(all(resultado['comparaciones_parciales'].values()))
            self.assertFalse(resultado['autoriza'])
            evidencia = copy.deepcopy(self.evidencia)
            del evidencia['inventario'][categoria][0][campo]
            with self.subTest(categoria=categoria), self.assertRaises(ValueError):
                self.comparar(evidencia)

    def test_identidad_y_hash_aprobado_son_obligatorios(self):
        evidencia = copy.deepcopy(self.evidencia)
        evidencia['fin']['conexion'] = 8
        with self.assertRaises(ValueError): self.comparar(evidencia)
        hashes = dict(self.hashes)
        del hashes['manifiesto_estructurado']
        with self.assertRaises(ValueError): self.comparar(hashes=hashes)
        hashes = dict(self.hashes, manifiesto_estructurado='0' * 64)
        with self.assertRaises(ValueError): self.comparar(hashes=hashes)

    def test_checks_no_se_declaran_equivalentes_y_una_tabla_ausente_no_pasa(self):
        evidencia = copy.deepcopy(self.evidencia)
        evidencia['inventario']['checks'] = [{'CONSTRAINT_NAME': 'sintetico', 'CHECK_CLAUSE': '1=1'}]
        resultado = self.comparar(evidencia)
        self.assertIn('checks', resultado['no_verificado'])
        self.assertFalse(resultado['coincide_completamente'])
        self.assertFalse(resultado['autoriza'])
        evidencia['inventario']['tablas'].pop()
        self.assertFalse(self.comparar(evidencia)['comparaciones_parciales']['tablas_motor'])

    def test_propiedades_adicionales_diferentes_o_ausentes_rechazan(self):
        pruebas = [
            ('columnas', lambda f: f['COLUMN_TYPE'] == 'varchar(32)', 'COLUMN_TYPE', 'varchar(33)', 'tipos_grafia_reconocida'),
            ('columnas', lambda f: f['CHARACTER_SET_NAME'] == 'ascii', 'COLLATION_NAME', 'ascii_general_ci', 'charset_declarado'),
            ('columnas', lambda f: f['EXTRA'] == 'auto_increment', 'EXTRA', '', 'extra_literal'),
            ('columnas', lambda f: True, 'GENERATION_EXPRESSION', '1+1', 'sin_expresiones_generadas_literal'),
            ('columnas', lambda f: f['COLUMN_DEFAULT'] == '0', 'COLUMN_DEFAULT', '1', 'default_cero_literal'),
            ('checks', lambda f: True, 'CONSTRAINT_NAME', 'otro_check', 'checks_solo_nombres'),
            ('foraneas', lambda f: True, 'REFERENCED_COLUMN_NAME', 'otra', 'foraneas_columnas_y_reglas'),
            ('referencias', lambda f: True, 'DELETE_RULE', 'CASCADE', 'foraneas_columnas_y_reglas'),
        ]
        for categoria, predicado, campo, valor, comparacion in pruebas:
            with self.subTest(campo=campo):
                evidencia = copy.deepcopy(self.evidencia)
                fila = next(f for f in evidencia['inventario'][categoria] if predicado(f))
                fila[campo] = valor
                resultado = self.comparar(evidencia)
                self.assertFalse(resultado['comparaciones_parciales'][comparacion])
                self.assertFalse(resultado['autoriza'])
                evidencia = copy.deepcopy(self.evidencia)
                fila = next(f for f in evidencia['inventario'][categoria] if predicado(f))
                del fila[campo]
                with self.assertRaises(ValueError): self.comparar(evidencia)

    def test_equivalencia_check_no_se_infiere_de_nombre(self):
        evidencia = copy.deepcopy(self.evidencia)
        evidencia['inventario']['checks'][0]['CHECK_CLAUSE'] = '1=1'
        resultado = self.comparar(evidencia)
        self.assertTrue(resultado['comparaciones_parciales']['checks_solo_nombres'])
        self.assertIn('checks', resultado['no_verificado'])
        self.assertFalse(resultado['autoriza'])
        for invalido in (None, '', 1):
            evidencia['inventario']['checks'][0]['CHECK_CLAUSE'] = invalido
            with self.subTest(invalido=invalido), self.assertRaises(ValueError): self.comparar(evidencia)

    def test_rechaza_duplicados_y_no_confunde_claves_ordinarias_con_foraneas(self):
        evidencia = copy.deepcopy(self.evidencia)
        f = evidencia['inventario']['foraneas'][0]
        evidencia['inventario']['foraneas'].append(copy.deepcopy(f))
        with self.assertRaises(ValueError): self.comparar(evidencia)
        evidencia = copy.deepcopy(self.evidencia)
        evidencia['inventario']['foraneas'].append({'TABLE_NAME': 'roles', 'CONSTRAINT_NAME': 'PRIMARY',
            'COLUMN_NAME': 'id', 'ORDINAL_POSITION': 1, 'REFERENCED_TABLE_SCHEMA': None,
            'REFERENCED_TABLE_NAME': None, 'REFERENCED_COLUMN_NAME': None})
        self.assertTrue(self.comparar(evidencia)['comparaciones_parciales']['foraneas_columnas_y_reglas'])

    def test_fuente_y_manifiesto_modificados_rechazan(self):
        for clave in ('manifiesto_estructurado', '000', '001', '002', 'guardia', 'manifiesto'):
            ruta = self.raiz / mod.ARCHIVOS[clave]
            antes = ruta.read_bytes()
            ruta.write_bytes(antes + b' ')
            with self.subTest(clave=clave), self.assertRaises(ValueError): self.comparar()
            ruta.write_bytes(antes)

    def test_usa_los_bytes_hasheados_aunque_archivo_cambie_despues(self):
        ruta = self.raiz / mod.ARCHIVOS['manifiesto_estructurado']
        original = Path.read_bytes
        def leer_y_cambiar(path):
            datos = original(path)
            if path == ruta:
                path.write_bytes(b'no es el manifiesto aprobado')
            return datos
        with patch.object(Path, 'read_bytes', leer_y_cambiar):
            resultado = self.comparar()
        self.assertTrue(all(resultado['comparaciones_parciales'].values()))
        self.assertFalse(resultado['autoriza'])
        with self.assertRaises(ValueError): self.comparar()

    def test_json_duplicado_y_hash_fuente_del_manifiesto_rechazados(self):
        ruta = self.raiz / mod.ARCHIVOS['manifiesto_estructurado']
        for datos in (b'{"estado":1,"estado":2}',
                      json.dumps(dict(self.manifiesto, sha256_fuentes={})).encode()):
            ruta.write_bytes(datos)
            hashes = dict(self.hashes, manifiesto_estructurado=hashlib.sha256(datos).hexdigest())
            with self.assertRaises(ValueError): self.comparar(hashes=hashes)


if __name__ == '__main__':
    unittest.main()
