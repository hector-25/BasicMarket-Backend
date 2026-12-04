"""Validación offline de un candidato, no prueba de un esquema MySQL."""
import copy
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('generador_estructurado', ROOT / 'generar_manifiesto_estructurado.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ManifiestoEstructurado(unittest.TestCase):
    def setUp(self):
        self.candidato = json.loads((ROOT / 'manifiesto-estructurado-rf01.json').read_text(encoding='utf-8'))

    def test_reproducible_y_no_autorizado(self):
        self.assertEqual(self.candidato, mod.construir())
        self.assertIs(self.candidato['autorizado'], False)
        self.assertEqual(tuple(self.candidato['tablas']), mod.TABLAS)
        self.assertEqual(self.candidato['roles']['valores'], ['cliente', 'cajero', 'repartidor', 'administrador'])

    def test_cobertura_literal_de_cada_clausula_fuente(self):
        fuente = json.loads((ROOT / 'manifiesto-esquema-rf01.json').read_text(encoding='utf-8'))
        for nombre, tabla in self.candidato['tablas'].items():
            ddl = fuente['tablas'][nombre]['create_table_sql']
            cuerpo = ddl.split('(\n', 1)[1].rsplit('\n) ENGINE=InnoDB;', 1)[0]
            clausulas = [obj['sql_fuente'] for tipo in ('columnas', 'indices', 'checks', 'foraneas') for obj in tabla[tipo]]
            with self.subTest(tabla=nombre):
                self.assertCountEqual(clausulas, mod.dividir(cuerpo))
                self.assertTrue(tabla['columnas'])
                self.assertTrue(tabla['indices'])
                self.assertEqual(tabla['motor'], 'InnoDB')
                self.assertEqual(tabla['cotejamiento']['origen'], 'heredado_del_esquema')

    def test_campos_relevantes_y_orden_compuesto(self):
        tablas = self.candidato['tablas']
        usuarios = {col['nombre']: col for col in tablas['usuarios']['columnas']}
        self.assertEqual(usuarios['habilitado']['tipo_fuente'], 'BOOLEAN')
        self.assertEqual(usuarios['habilitado']['default_declarado'], 'TRUE')
        self.assertTrue(usuarios['correo_verificado_en']['nullable'])
        self.assertIsNone(usuarios['nombre']['cotejamiento_declarado'])
        roles = tablas['roles']['columnas']
        self.assertEqual(roles[1]['cotejamiento_declarado'], 'ascii_bin')
        envio = tablas['envios_verificacion']
        fk = envio['foraneas'][0]
        self.assertEqual(fk['columnas'], ['verificacion_id', 'usuario_id'])
        self.assertEqual(fk['columnas_referenciadas'], ['id', 'usuario_id'])
        self.assertEqual((fk['on_delete'], fk['on_update']), ('RESTRICT', 'RESTRICT'))
        self.assertIn(['verificacion_id', 'usuario_id'], [i['columnas'] for i in envio['indices']])
        checks = {c['nombre']: c['expresion_fuente'] for c in tablas['versiones_esquema']['checks']}
        self.assertIn("'^[0-9a-fA-F]{64}$'", checks['ck_version_checksum'])

    def test_fuente_modificada_rechazada(self):
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            shutil.copytree(ROOT / 'migraciones', raiz / 'migraciones', ignore=shutil.ignore_patterns('003*', '004*'))
            ruta = raiz / 'migraciones' / '001-esquema.sql'
            ruta.write_bytes(ruta.read_bytes() + b'\n')
            with self.assertRaises(ValueError):
                mod.construir(raiz)

    def test_cambios_en_candidato_no_son_reproducibles(self):
        for cambio in ('columna', 'indice', 'check', 'foranea', 'rol'):
            copia = copy.deepcopy(self.candidato)
            if cambio == 'columna': copia['tablas']['usuarios']['columnas'][0]['nullable'] = True
            if cambio == 'indice': copia['tablas']['envios_verificacion']['indices'][-1]['columnas'].reverse()
            if cambio == 'check': copia['tablas']['versiones_esquema']['checks'][0]['expresion_fuente'] += ' OR 1'
            if cambio == 'foranea': copia['tablas']['envios_verificacion']['foraneas'][0]['on_delete'] = 'CASCADE'
            if cambio == 'rol': copia['roles']['valores'].pop()
            with self.subTest(cambio=cambio):
                self.assertNotEqual(copia, mod.construir())


if __name__ == '__main__':
    unittest.main()
