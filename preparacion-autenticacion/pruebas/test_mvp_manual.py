import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MANUAL = ROOT / 'mvp-manual'


def sql(path):
    return path.read_text(encoding='utf-8')


def normalizar(texto):
    texto = re.sub(r'(?m)^\s*--.*$', '', texto)
    return re.sub(r'\s+', '', texto)


class ManualMvpTest(unittest.TestCase):
    def test_diez_tablas_identicas_a_001_sin_barrera(self):
        fuente = sql(ROOT / 'migraciones' / '001-esquema.sql')
        fuente = fuente[fuente.index('CREATE TABLE roles'):]
        candidato = sql(MANUAL / '01-esquema.sql')
        self.assertEqual(normalizar(fuente), normalizar(candidato))
        self.assertEqual(len(re.findall(r'\bCREATE\s+TABLE\b', normalizar_comentarios(candidato), re.I)), 10)

    def test_roles_reutilizan_002(self):
        self.assertEqual(normalizar(sql(ROOT / 'migraciones' / '002-roles.sql')),
                         normalizar(sql(MANUAL / '02-roles.sql')))

    def test_dos_tablas_intentos_equivalen_a_004_comentada(self):
        fuente = sql(ROOT / 'migraciones' / '004-intentos-propuesta.sql')
        fuente = fuente[fuente.index('-- CREATE TABLE intentos_autenticacion'):fuente.index('-- CHECK no fuerza')]
        fuente = re.sub(r'(?m)^-- ?', '', fuente)
        candidato = sql(MANUAL / '03-intentos.sql')
        self.assertEqual(normalizar(fuente), normalizar(candidato))
        self.assertEqual(len(re.findall(r'\bCREATE\s+TABLE\b', normalizar_comentarios(candidato), re.I)), 2)

    def test_grants_y_publico_no_tienen_sql_ejecutable(self):
        grants = sql(MANUAL / '04-grants-candidatos.sql')
        self.assertEqual(normalizar(grants), '')
        self.assertNotRegex(grants, r'(?im)^\s*GRANT\b')
        self.assertNotRegex(grants, r'(?i)GRANT\s+.*\bTO\s+\x27PUBLICO\x27')


def normalizar_comentarios(texto):
    return re.sub(r'(?m)^\s*--.*$', '', texto)


if __name__ == '__main__':
    unittest.main()
