"""Verificación textual local; no interpreta ni ejecuta SQL."""
import copy
import json
from pathlib import Path
import re
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
TABLAS = {'versiones_esquema', 'roles', 'usuarios', 'credenciales',
          'verificaciones_email', 'envios_verificacion', 'sesiones',
          'renovaciones_sesion', 'recuperaciones_contrasena',
          'envios_recuperacion', 'auditoria_autenticacion'}
ROLES_SQL = "INSERT INTO roles (codigo) VALUES ('cliente'), ('cajero'), ('repartidor'), ('administrador');"


def leer_fuentes():
    resultado = {}
    for etapa, archivo in (('000', '000-registro.sql'), ('001', '001-esquema.sql')):
        texto = (ROOT / 'migraciones' / archivo).read_text(encoding='utf-8')
        # Estas fuentes concretas contienen un CREATE TABLE por bloque y no
        # contienen punto y coma en literales de sus definiciones.
        matches = re.findall(r'(?ms)^CREATE TABLE ([a-z_]+) (\(.*?^\) ENGINE=InnoDB;)', texto)
        for nombre, cuerpo in matches:
            if nombre in resultado:
                raise ValueError('Tabla duplicada')
            resultado[nombre] = {'migracion': etapa, 'create_table_sql': 'CREATE TABLE ' + nombre + ' ' + cuerpo}
        if len(matches) != (1 if etapa == '000' else 10):
            raise ValueError('Extracción incompleta')
    roles = (ROOT / 'migraciones' / '002-roles.sql').read_text(encoding='utf-8')
    lineas = [linea for linea in roles.splitlines() if linea.startswith('INSERT INTO roles ')]
    if len(lineas) != 1:
        raise ValueError('Inserción de roles incompleta')
    return resultado, lineas[0]


def validar(manifiesto):
    if set(manifiesto) != {'estado', 'autorizado', 'advertencia', 'tablas', 'roles_sql'}:
        raise ValueError('Campos incompatibles')
    if manifiesto['estado'] != 'candidato_fuente_no_normalizado' or manifiesto['autorizado'] is not False:
        raise ValueError('Estado incompatible')
    if set(manifiesto['tablas']) != TABLAS:
        raise ValueError('Tablas incompatibles')
    tablas, roles = leer_fuentes()
    if set(tablas) != TABLAS or manifiesto['tablas'] != tablas:
        raise ValueError('Definiciones incompatibles')
    if roles != ROLES_SQL or manifiesto['roles_sql'] != ROLES_SQL:
        raise ValueError('Roles incompatibles')


class ManifiestoFuente(unittest.TestCase):
    def setUp(self):
        self.manifiesto = json.loads((ROOT / 'manifiesto-esquema-rf01.json').read_text(encoding='utf-8'))

    def test_tablas_y_roles_fieles_a_fuentes(self):
        validar(self.manifiesto)

    def test_tablas_faltantes_adicionales_y_definicion_alterada(self):
        for caso in ('faltante', 'adicional', 'alterada', 'truncada'):
            manifiesto = copy.deepcopy(self.manifiesto)
            if caso == 'faltante': del manifiesto['tablas']['sesiones']
            if caso == 'adicional': manifiesto['tablas']['extra'] = {}
            if caso == 'alterada': manifiesto['tablas']['roles']['create_table_sql'] += ' ALTERADO'
            if caso == 'truncada': manifiesto['tablas']['usuarios']['create_table_sql'] = 'CREATE TABLE usuarios'
            with self.subTest(caso=caso), self.assertRaises(ValueError):
                validar(manifiesto)

    def test_roles_faltantes_adicionales_y_alterados(self):
        for roles in ('', ROLES_SQL.replace("('cajero'), ", ''), ROLES_SQL + " ('otro')", ROLES_SQL.upper()):
            manifiesto = copy.deepcopy(self.manifiesto)
            manifiesto['roles_sql'] = roles
            with self.subTest(roles=roles), self.assertRaises(ValueError):
                validar(manifiesto)

    def test_fuentes_simuladas_incompletas_o_alteradas(self):
        tablas, roles = leer_fuentes()
        for cambio in ('tabla', 'roles'):
            copia = copy.deepcopy(tablas)
            if cambio == 'tabla': del copia['sesiones']
            with patch(__name__ + '.leer_fuentes', return_value=(copia, roles if cambio == 'tabla' else 'alterado')):
                with self.subTest(cambio=cambio), self.assertRaises(ValueError):
                    validar(self.manifiesto)


if __name__ == '__main__':
    unittest.main()
