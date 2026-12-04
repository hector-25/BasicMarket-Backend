"""Contraste estático y simulaciones: no ejecuta ni valida SQL de MySQL."""
import hashlib
import importlib.util
from pathlib import Path
import re
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def cargar(nombre, archivo):
    spec = importlib.util.spec_from_file_location(nombre, ROOT / archivo)
    modulo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return modulo


ejecutor = cargar('ejecutor_guardia', 'ejecutor_controlado.py')
recolector_test = cargar('doble_guardia', 'pruebas/test_recolector_metadatos.py')


class Guardia004Estatica(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guardia = (ROOT / 'guardia.sql').read_text(encoding='utf8')
        cls.candidata = (ROOT / 'migraciones/004-intentos-propuesta.sql').read_text(encoding='utf8')
        cls.bloque = cls.guardia.split('-- INICIO GUARDIA 004 PROPUESTA:', 1)[1].split('\n', 1)[1]

    def test_bloque_solo_comentarios_y_sql_historico_inalterado(self):
        self.assertTrue(all(not l.strip() or l.lstrip().startswith('--') for l in self.bloque.splitlines()))
        efectivo = '\n'.join(l for l in self.guardia.splitlines() if l.strip() and not l.lstrip().startswith('--'))
        self.assertEqual(hashlib.sha256(efectivo.encode()).hexdigest(),
                         'a2379d7a53202de913bc60a645ce441d8f34b3426d9e109aef17efe156a66c50')

    def test_objetos_contrastados_con_ddl_candidato(self):
        tablas = set(re.findall(r'^-- CREATE TABLE (\w+)\s*\(', self.candidata, re.M))
        triggers = set(re.findall(r'^-- CREATE TRIGGER (\w+)\b', self.candidata, re.M))
        rutinas = set(re.findall(r'^-- CREATE DEFINER\s*=\s*\S+\s+PROCEDURE (\w+)\b', self.candidata, re.M))
        self.assertEqual(tablas, {'intentos_autenticacion', 'intentos_coordinacion'})
        self.assertEqual(triggers, {'bu_intentos_irreversibles', 'bu_sesiones_irreversibles', 'bu_renovaciones_irreversibles'})
        self.assertEqual(rutinas, {'purgar_intento', 'candidatos_purga'})
        for nombre in tablas | triggers | rutinas:
            self.assertIn(nombre, self.bloque)
        for filtro in ('information_schema.TABLES', 'information_schema.TRIGGERS',
                       'information_schema.ROUTINES', 'information_schema.EVENTS'):
            self.assertIn(filtro, self.bloque)
        self.assertRegex(self.bloque, r'TRIGGER_SCHEMA = BINARY DATABASE\(\)\) = 0')
        self.assertRegex(self.bloque, r'ROUTINE_SCHEMA = BINARY DATABASE\(\)\) = 0')

    def test_controles_de_identidad_historia_y_roles(self):
        for texto in ('DATABASE()', 'CURRENT_USER()', '@@server_uuid', '@@port', 'VERSION()',
                      'basicmarket_auth_sesiones_aislada', '3307', '8.4.13',
                      '@sha256_000', '@sha256_001', '@sha256_002', "BINARY '000'",
                      "BINARY '001'", "BINARY '002'", "BINARY '003'", "BINARY '004'",
                      "BINARY 'aplicada'", 'checksum_sha256', 'COUNT(DISTINCT BINARY codigo)',
                      "BINARY 'cliente'", "BINARY 'cajero'", "BINARY 'repartidor'", "BINARY 'administrador'",
                      'COALESCE((', 'PREPARE comprobacion_004'):
            with self.subTest(texto=texto):
                self.assertIn(texto, self.bloque)

    def test_barreras_ejecutor(self):
        self.assertNotIn('004', ejecutor.FILES)
        self.assertNotIn('003', ejecutor.FILES)
        with patch.object(ejecutor.subprocess, 'run', side_effect=AssertionError('prohibido')):
            with self.assertRaises(RuntimeError):
                ejecutor.main()

    def test_objetos_parciales_detectados_por_cursor_simulado(self):
        for clase, campo, nombres in (
            ('tablas', 'TABLE_NAME', ('intentos_autenticacion', 'intentos_coordinacion')),
            ('triggers', 'TRIGGER_NAME', ('bu_intentos_irreversibles', 'bu_sesiones_irreversibles', 'bu_renovaciones_irreversibles')),
            ('rutinas', 'ROUTINE_NAME', ('purgar_intento', 'candidatos_purga')),
        ):
            for nombre in nombres:
                cursor = recolector_test.CursorFalso()
                fila = {campo: nombre}
                if clase == 'tablas':
                    fila.update(TABLE_TYPE='BASE TABLE', ENGINE='InnoDB', TABLE_COLLATION='utf8mb4_0900_bin')
                cursor.inventario[clase].append(fila)
                with self.subTest(clase=clase, nombre=nombre), self.assertRaises(recolector_test.mod.EvidenciaIncompleta):
                    recolector_test.mod.recolectar_metadatos(cursor, recolector_test.AUTORIZADO, ('versiones_esquema',))


if __name__ == '__main__':
    unittest.main()
