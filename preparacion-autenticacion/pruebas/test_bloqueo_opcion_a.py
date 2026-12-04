"""NO EJECUTAR contra MySQL; pruebas locales simuladas de biblioteca estándar."""
import importlib.util
from pathlib import Path
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('prototipo_seguro', ROOT / 'ejecutor_controlado.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class Bloqueo(unittest.TestCase):
    def test_main_no_abre_cliente_ni_pide_datos(self):
        with mock.patch.object(mod.subprocess, 'run') as run, mock.patch('builtins.input') as entrada:
            with self.assertRaises(RuntimeError):
                mod.main()
            run.assert_not_called()
            entrada.assert_not_called()

    def test_sql_003_no_es_ejecutable_y_no_acepta_rol(self):
        text = (ROOT / 'migraciones' / '003-procedimiento-borrador.sql').read_text(encoding='utf8')
        self.assertTrue(all(not line.strip() or line.lstrip().startswith('--') for line in text.splitlines()))
        self.assertNotIn('003', mod.FILES)
        self.assertNotIn('IN p_rol', text)
        self.assertIn("WHERE codigo = 'cliente'", text)

    def test_guardia_conversion_regex(self):
        text = (ROOT / 'guardia.sql').read_text(encoding='utf8')
        self.assertIn('CAST(VERSION() AS CHAR CHARACTER SET utf8mb4) REGEXP', text)

    def test_diseno_transaccional_bloqueado(self):
        text = (ROOT / 'migraciones' / '003-procedimiento-borrador.sql').read_text(encoding='utf8')
        for table in ('usuarios', 'credenciales', 'verificaciones_email',
                      'envios_verificacion', 'auditoria_autenticacion'):
            self.assertIn('INSERT INTO ' + table, text)
        for item in ('PRECONDICION_NO_RESUELTA', 'SQL SECURITY DEFINER',
                     'DECLARE EXIT HANDLER FOR SQLEXCEPTION', 'ROLLBACK;',
                     'RESIGNAL;', 'START TRANSACTION;', 'UTC_TIMESTAMP(6)',
                     'TIMESTAMPADD(MINUTE,15,v_ahora)', 'COMMIT;'):
            self.assertIn(item, text)
        self.assertLess(text.index('PRECONDICION_NO_RESUELTA'), text.index('DECLARE EXIT HANDLER'))
        self.assertLess(text.index('COMMIT;'), text.index('SET p_usuario = v_usuario;'))
        self.assertNotIn('IN p_rol', text)


if __name__ == '__main__':
    unittest.main()
