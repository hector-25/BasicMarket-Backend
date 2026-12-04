import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
MVP = ROOT / 'base-datos-mvp'


def sql(name):
    return (MVP / name).read_text(encoding='utf-8')


def sin_comentarios(texto):
    """Quita comentarios de linea y de bloque para analizar solo SQL ejecutable."""
    texto = re.sub(r'/\*.*?\*/', ' ', texto, flags=re.S)
    return re.sub(r'(?m)^\s*--.*$', '', texto)


class BaseDatosMvpTest(unittest.TestCase):
    def test_esquema_incluye_tablas_del_modulo_1(self):
        texto = sin_comentarios(sql('01-esquema.sql'))
        for tabla in [
            'roles', 'usuarios', 'credenciales', 'verificaciones_email',
            'envios_verificacion', 'sesiones', 'renovaciones_sesion',
            'recuperaciones_contrasena', 'envios_recuperacion',
            'auditoria_autenticacion', 'intentos_login',
            'intentos_coordinacion', 'intentos_autenticacion'
        ]:
            self.assertRegex(texto, rf'CREATE TABLE {tabla}\b')

    def test_barrera_de_registro_solo_permite_cliente(self):
        texto = sql('01-esquema.sql')
        self.assertIn('trg_usuarios_registro_solo_cliente', texto)
        self.assertEqual(texto.count("BINARY SUBSTRING_INDEX(USER(), '@', 1) = BINARY 'bm_auth_registro'"), 2)
        self.assertIn("codigo = 'cliente'", texto)
        self.assertIn('trg_credenciales_registro_solo_cliente', texto)
        self.assertIn('no puede verificar el correo', texto)

    def test_roles_iniciales(self):
        texto = sin_comentarios(sql('02-roles.sql'))
        for rol in ['cliente', 'cajero', 'repartidor', 'administrador']:
            self.assertIn(f"'{rol}'", texto)

    def test_permisos_no_conceden_administracion_global(self):
        texto = sin_comentarios(sql('03-permisos.sql'))
        self.assertNotRegex(texto, r'(?im)^\s*GRANT\s+ALL\b')
        self.assertNotRegex(texto, r'(?i)GRANT\s+OPTION')
        self.assertNotRegex(texto, r'(?im)^\s*GRANT\s+.*\b(CREATE|DROP|ALTER|TRIGGER|REFERENCES)\b')
        self.assertNotRegex(texto, r"(?im)^\s*GRANT\s+.*\bTO\s+'root'")

    def test_registro_publico_solo_inserta(self):
        original = sql('03-permisos.sql')
        inicio = original.index('-- Registro publico')
        fin = original.index('-- Aprovisionamiento manual')
        registro = sin_comentarios(original[inicio:fin])
        self.assertIn('GRANT', registro)
        self.assertNotRegex(registro, r'(?i)\bUPDATE\b')
        self.assertNotRegex(registro, r'(?i)\bDELETE\b')
        self.assertNotRegex(registro, r'(?i)\bCREATE\b')

    def test_comandos_no_contienen_contrasenas_reales(self):
        texto = (MVP / 'COMANDOS-CMD.md').read_text(encoding='utf-8')
        self.assertNotRegex(texto, r"(?i)IDENTIFIED BY\s+'(?!<)[^']+'")
        self.assertIn('<CLAVE_APP>', texto)
        self.assertIn('<CLAVE_REGISTRO>', texto)
        self.assertIn('<CLAVE_PROVISION>', texto)


if __name__ == '__main__':
    unittest.main()
