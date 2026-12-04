"""Pruebas sin cliente ni servidor MySQL; no demuestran comportamiento SQL."""
import hashlib
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('ejecutor', ROOT / 'ejecutor_controlado.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class Lote(unittest.TestCase):
    def args(self, stage='000'):
        source = (ROOT / 'migraciones' / mod.FILES[stage]).read_bytes()
        guard = (ROOT / 'guardia.sql').read_bytes()
        return dict(stage=stage, phase='prueba_aislada', identity='cuenta@host',
                    uuid='01234567-89ab-cdef-0123-456789abcdef', port=1234,
                    version='8.4.13', approved_hash=hashlib.sha256(source).hexdigest(),
                    previous_hash='a' * 64, source=source,
                    guard=guard, guard_hash=hashlib.sha256(guard).hexdigest())

    def test_orden_y_fases(self):
        for stage in mod.FILES:
            args = self.args(stage)
            batch = mod.build_batch(**args)
            self.assertLess(batch.index('PREPARE comprobacion'), batch.index('@bm_guardia_conn = CONNECTION_ID()'))
            self.assertLess(batch.index('@bm_guardia_conn = CONNECTION_ID()'), batch.index(args['source'].decode('utf8')))
            self.assertIn('information_schema.TABLES', batch)
            if stage == '002':
                self.assertLess(batch.index('START TRANSACTION'), batch.index('INSERT INTO roles'))
                self.assertLess(batch.index('@bm_filas = ROW_COUNT()'), batch.index('COMMIT;'))

    def test_parametros_invalidos(self):
        for key, value in [('phase', ''), ('phase', 'otra'), ('stage', '003'),
                           ('identity', None), ('identity', ''), ('uuid', ''),
                           ('port', 0), ('port', 65536), ('version', '10.11'),
                           ('approved_hash', '0' * 64)]:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                mod.build_batch(**(self.args() | {key: value}))

    def test_entrada_no_es_sql(self):
        args = self.args()
        args['identity'] = "x' OR 1=1 --"
        self.assertNotIn(args['identity'], mod.build_batch(**args))

    def test_guardia_contiene_campos_y_fases(self):
        guard = (ROOT / 'guardia.sql').read_text(encoding='utf8')
        for text in ('DATABASE()', 'CURRENT_USER()', '@@server_uuid', '@@port',
                     'VERSION()', '@fase_esperada', 'migracion_final', 'prueba_aislada'):
            self.assertIn(text, guard)


if __name__ == '__main__':
    unittest.main()
