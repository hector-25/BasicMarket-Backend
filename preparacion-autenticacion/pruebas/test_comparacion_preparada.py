"""Pruebas sintéticas sin conexiones ni archivos privados."""
import copy
import hashlib
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('comparacion', ROOT / 'comparacion_preparada.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class ComparacionPreparada(unittest.TestCase):
    def setUp(self):
        self.identidad = {'uuid': 'uuid-sintetico', 'puerto': 3307, 'version': '8.4.13',
                          'base': 'base_sintetica', 'identidad': 'cuenta@host'}
        inventario = {k: [] for k in ('tablas', 'columnas', 'indices', 'restricciones',
                                      'foraneas', 'referencias', 'checks', 'triggers', 'rutinas', 'eventos')}
        inventario['tablas'] = [{'TABLE_NAME': 'ejemplo'}]
        self.esperado = {'inventario': inventario, 'definiciones': {'tablas': {'ejemplo': {'Create Table': 'DDL'}},
                                                                   'triggers': {}, 'rutinas': {}}}
        extremo = dict(self.identidad, conexion=1, instante='instante')
        self.observado = dict(copy.deepcopy(self.esperado), inicio=extremo.copy(), fin=extremo.copy(),
                              visibilidad_acreditada=False)

    def test_igualdad_no_autoriza(self):
        resultado = mod.comparar_evidencia(self.observado, self.esperado, self.identidad)
        self.assertTrue(resultado['coincide_literalmente'])
        self.assertFalse(resultado['autoriza'])

    def test_cambios_y_objetos_inesperados(self):
        for categoria in self.esperado['inventario']:
            observado = copy.deepcopy(self.observado)
            observado['inventario'][categoria].append({'sintetico': 'cambio'})
            self.assertFalse(mod.comparar_evidencia(observado, self.esperado, self.identidad)['coincide_literalmente'])

    def test_incompleto_identidad_y_visibilidad(self):
        for alteracion in ('incompleto', 'identidad', 'conexion', 'visibilidad'):
            observado = copy.deepcopy(self.observado)
            if alteracion == 'incompleto': del observado['inventario']['checks']
            if alteracion == 'identidad': observado['fin']['base'] = 'otra'
            if alteracion == 'conexion': observado['fin']['conexion'] = 2
            if alteracion == 'visibilidad': observado['visibilidad_acreditada'] = True
            with self.subTest(alteracion=alteracion), self.assertRaises(ValueError):
                mod.comparar_evidencia(observado, self.esperado, self.identidad)

    def test_hashes_externos_y_archivos_fijos(self):
        with tempfile.TemporaryDirectory() as directorio:
            raiz = Path(directorio)
            hashes = {}
            for nombre, relativo in mod.ARCHIVOS.items():
                ruta = raiz / relativo
                ruta.parent.mkdir(parents=True, exist_ok=True)
                datos = nombre.encode()
                ruta.write_bytes(datos)
                hashes[nombre] = hashlib.sha256(datos).hexdigest()
            self.assertTrue(mod.verificar_archivos(hashes, raiz))
            (raiz / mod.ARCHIVOS['001']).write_bytes(b'cambio')
            with self.assertRaises(ValueError): mod.verificar_archivos(hashes, raiz)
            with self.assertRaises(ValueError): mod.verificar_archivos({'../.env': '0' * 64}, raiz)


if __name__ == '__main__':
    unittest.main()
