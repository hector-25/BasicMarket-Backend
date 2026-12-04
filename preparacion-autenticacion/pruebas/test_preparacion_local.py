"""NO EJECUTAR contra MySQL: simulaciones locales sin procesos ni conexiones."""
import configparser
import hashlib
import importlib.util
from pathlib import Path
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('prototipo_local', ROOT / 'ejecutor_controlado.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def entrada(etapa='002', fase='prueba_aislada'):
    datos = (ROOT / 'migraciones' / mod.FILES[etapa]).read_bytes()
    guardia = (ROOT / 'guardia.sql').read_bytes()
    return dict(stage=etapa, phase=fase, identity='identidad_sintetica@host',
                uuid='01234567-89ab-cdef-0123-456789abcdef', port=1234,
                version='8.4.13', approved_hash=hashlib.sha256(datos).hexdigest(),
                previous_hash='a' * 64, source=datos,
                guard=guardia, guard_hash=hashlib.sha256(guardia).hexdigest())


def archivo_falso(texto, absoluto=True, existente=True, dentro=False):
    ruta = mock.Mock()
    ruta.is_absolute.return_value = absoluto
    ruta.is_file.return_value = existente
    ruta.resolve.return_value = ROOT if dentro else Path(ROOT.anchor) / 'externo_ficticio' / 'opciones'
    ruta.read_text.return_value = texto
    return ruta


class PruebasLocales(unittest.TestCase):
    def test_uuid_formato_canonico_y_malformados(self):
        for uuid in ('01234567-89ab-cdef-0123-456789abcdef', '01234567-89AB-CDEF-0123-456789ABCDEF'):
            with self.subTest(uuid=uuid):
                mod.build_batch(**(entrada('000') | {'uuid': uuid}))
        for uuid in ('-' * 36, '0123456789abcdef0123456789abcdef',
                     '01234567-89ab-cdef-0123-456789abcdeg', '{01234567-89ab-cdef-0123-456789abcdef}'):
            with self.subTest(uuid=uuid), self.assertRaises(ValueError):
                mod.build_batch(**(entrada('000') | {'uuid': uuid}))

    def test_hash_fuente_y_anterior_002(self):
        datos = entrada()
        lote = mod.build_batch(**datos)
        self.assertIn(mod.literal(datos['previous_hash']), lote)
        for cambio in ({'previous_hash': None}, {'previous_hash': 'G' * 64},
                       {'previous_hash': 'a' * 63}, {'approved_hash': 'f' * 64},
                       {'source': datos['source'] + b'alterado'}):
            with self.subTest(cambio=list(cambio)), self.assertRaises(ValueError):
                mod.build_batch(**(datos | cambio))
        # Un hash sintácticamente válido no se compara localmente con 001: se
        # incorpora al SQL; la comparación real de estado nunca se ha ensayado.
        otro = mod.build_batch(**(datos | {'previous_hash': 'b' * 64}))
        self.assertIn(mod.literal('b' * 64), otro)

    def test_hash_guardia_valida_bytes_y_rechaza_cambios(self):
        datos = entrada('000')
        self.assertIn(datos['guard'].decode('utf8'), mod.build_batch(**datos))
        for cambio in ({'guard': datos['guard'] + b'\n-- ALTERACION_SIMULADA'},
                       {'guard_hash': '0' * 64}, {'guard_hash': None},
                       {'guard_hash': 'A' * 64}, {'guard_hash': 'a' * 63},
                       {'guard': datos['guard'].decode('utf8')}):
            with self.subTest(cambio=list(cambio)), self.assertRaises(ValueError), \
                 mock.patch.object(mod.subprocess, 'run') as proceso:
                mod.build_batch(**(datos | cambio))
            proceso.assert_not_called()

    def test_guardia_utf8_invalida_aunque_hash_coincida(self):
        datos = entrada('000')
        guardia = b'\xff'
        with self.assertRaises(UnicodeDecodeError):
            mod.build_batch(**(datos | {'guard': guardia, 'guard_hash': hashlib.sha256(guardia).hexdigest()}))

    def test_dos_fases_y_orden_002(self):
        for fase, base in mod.BASES.items():
            datos = entrada(fase=fase)
            lote = mod.build_batch(**datos)
            partes = [mod.literal(base), 'PREPARE comprobacion', '(SELECT COUNT(*) FROM roles) = 0',
                      'START TRANSACTION;', datos['source'].decode('utf8'),
                      '(SELECT COUNT(*) FROM roles) = 4', '@bm_filas = ROW_COUNT()', 'COMMIT;']
            # Los comentarios del diseño 004 pueden mencionar la misma expresión;
            # buscar cada parte después de la anterior evita confundirla con SQL efectivo.
            posiciones = []
            inicio = 0
            for parte in partes:
                posicion = lote.index(parte, inicio)
                posiciones.append(posicion)
                inicio = posicion + len(parte)
            with self.subTest(fase=fase):
                self.assertEqual(posiciones, sorted(posiciones))

    def test_config_parser_opciones_invalidas_y_sin_secretos_en_error(self):
        base = '[client]\nhost=host_ficticio\nport=1234\nuser=cuenta_ficticia\nssl-mode=VERIFY_IDENTITY\nssl-ca=ca_ficticia\n'
        mod.checked_config(archivo_falso(base))
        secreto = 'MARCADOR_SINTETICO_NO_SECRETO'
        casos = [base + 'force=1\n', base + 'reconnect=1\n', base + 'init-command=x\n',
                 base + '!include archivo\n', base + '[mysql]\nforce=1\n',
                 base.replace('VERIFY_IDENTITY', 'REQUIRED'), base.replace('ssl-ca=ca_ficticia\n', ''),
                 base.replace('host=host_ficticio', 'host='), base + '\x00',
                 base + 'host=duplicado\n', '[DEFAULT]\nforce=1\n' + base]
        for texto in casos:
            with self.subTest(caso=casos.index(texto)):
                with self.assertRaises((ValueError, configparser.Error)) as error:
                    mod.checked_config(archivo_falso(texto + '\n# ' + secreto))
                self.assertNotIn(secreto, str(error.exception))
        for ruta in (archivo_falso(base, absoluto=False), archivo_falso(base, existente=False),
                     archivo_falso(base, dentro=True)):
            with self.assertRaises(ValueError):
                mod.checked_config(ruta)

    def test_main_bloqueado_en_todos_los_escenarios_sin_reintento_ni_salida(self):
        for efecto in (OSError('MARCADOR_SINTETICO_NO_SECRETO'),
                       mock.Mock(returncode=1), mock.Mock(returncode=0)):
            with self.subTest(tipo=type(efecto).__name__), \
                 mock.patch.object(mod.subprocess, 'run', side_effect=efecto if isinstance(efecto, Exception) else None,
                                   return_value=efecto) as proceso, \
                 mock.patch('builtins.input') as leer, mock.patch('builtins.print') as imprimir:
                with self.assertRaises(RuntimeError) as error:
                    mod.main()
                self.assertNotIn('MARCADOR_SINTETICO_NO_SECRETO', str(error.exception))
                proceso.assert_not_called()
                leer.assert_not_called()
                imprimir.assert_not_called()


if __name__ == '__main__':
    unittest.main()
