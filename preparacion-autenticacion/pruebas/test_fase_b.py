"""Simulaciones puras: no prueban SQL ni visibilidad de MySQL."""
import copy
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('ejecutor_b', ROOT / 'ejecutor_controlado.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class FaseB(unittest.TestCase):
    def setUp(self):
        inventario = {t: {'columnas': {'id': 'definicion simulada'},
                          'indices': {'PRIMARY': 'definicion simulada'},
                          'foraneas': {}, 'checks': {}, 'motor': 'InnoDB',
                          'cotejamiento': 'simulado'} for t in mod.TABLES}
        self.a = {'base': 'basicmarket_auth_sesiones_aislada', 'identidad': 'cuenta@host',
                  'uuid': '01234567-89ab-cdef-0123-456789abcdef', 'puerto': 3307,
                  'version': '8.4.13', 'checksums': {v: v[0] * 64 for v in ('000', '001', '002')},
                  'inventario': inventario}
        self.o = copy.deepcopy(self.a)
        self.o.update(versiones={v: {'estado': 'aplicada', 'checksum': h}
                                 for v, h in self.a['checksums'].items()},
                      roles=['cliente', 'cajero', 'repartidor', 'administrador'],
                      objetos_adicionales=[])

    def test_valido_simulado(self):
        self.assertTrue(mod.validar_precondiciones_004(self.a, self.o))

    def test_inicializacion_000_sin_registro(self):
        del self.o['versiones']['000']
        self.assertTrue(mod.validar_precondiciones_004(self.a, self.o))

    def test_inicializacion_000_con_registro_incompatible(self):
        self.o['versiones']['000']['checksum'] = 'f' * 64
        with self.assertRaises(ValueError):
            mod.validar_precondiciones_004(self.a, self.o)

    def test_cambios_rechazados(self):
        casos = [lambda o: o.update(base='otra'), lambda o: o.update(puerto=3306),
                 lambda o: o.update(version='8.4.12'), lambda o: o.update(uuid=''),
                 lambda o: o['versiones'].update({'003': {'estado': 'aplicada', 'checksum': '0' * 64}}),
                 lambda o: o['versiones'].update({'004': {'estado': 'en_progreso', 'checksum': '0' * 64}}),
                 lambda o: o['versiones']['000'].update(estado='fallida'),
                 lambda o: o['checksums'].update({'001': 'f' * 64}),
                 lambda o: o['inventario'].pop('sesiones'),
                 lambda o: o['inventario']['roles']['columnas'].update(extra='x'),
                 lambda o: o.update(roles=['cliente'] * 4),
                 lambda o: o.update(objetos_adicionales=['intentos_autenticacion']),
                 lambda o: o.update(extra=True)]
        for cambio in casos:
            o = copy.deepcopy(self.o)
            cambio(o)
            with self.subTest(cambio=cambio), self.assertRaises(ValueError):
                mod.validar_precondiciones_004(self.a, o)

    def test_archivos_y_bloqueo(self):
        self.assertNotIn('003', mod.FILES)
        self.assertNotIn('004', mod.FILES)
        self.assertIn('003', mod.NO_APLICABLE)
        with patch.object(mod.subprocess, 'run', side_effect=AssertionError('proceso prohibido')):
            with self.assertRaises(RuntimeError):
                mod.main()
        lines = (ROOT / 'migraciones' / '004-intentos-propuesta.sql').read_text(encoding='utf-8').splitlines()
        self.assertTrue(all(not line.strip() or line.lstrip().startswith('--') for line in lines))


if __name__ == '__main__':
    unittest.main()
