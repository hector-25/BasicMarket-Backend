'use strict';

const { createComprobantesLocal, firma } = require('../pagos/adaptadores/comprobantes-local');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

describe('comprobantes locales aislados', () => {
  test.each([
    [Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), 'png'],
    [Buffer.from([255, 216, 255, 224]), 'jpeg'],
    [Buffer.from('%PDF-'), 'pdf'],
    [Buffer.from('archivo.png'), null],
    [Buffer.from([255, 216, 255, 0]), null],
    [null, null]
  ])('reconoce solo firmas en bytes', (bytes, expected) => expect(firma(bytes)).toBe(expected));

  test('sin configuración falla cerrado', async () => {
    await expect(createComprobantesLocal().guardar(Buffer.from('%PDF-'))).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  });
  test('una ruta relativa no permite escribir', async () => {
    await expect(createComprobantesLocal({ directory: '../fuera', maxBytes: 100 }).guardar(Buffer.from('%PDF-')))
      .rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
  });
  test.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '100', undefined])(
    'rechaza límite no válido %p', async (maxBytes) => {
      const directory = path.resolve(os.tmpdir(), 'comprobantes-no-configurado');
      await expect(createComprobantesLocal({ directory, maxBytes }).guardar(Buffer.from('%PDF-')))
        .rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
    }
  );
  test('las firmas son solo prefijos y no prueban MIME ni seguridad', () => {
    expect(firma(Buffer.from('%PDF-<script>contenido activo</script>'))).toBe('pdf');
    expect(firma(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))).toBe('png');
  });
  test('no crea archivos ni acepta firmas aisladas en un directorio temporal', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bm-comprobantes-test-'));
    try {
      const storage = createComprobantesLocal({ directory, maxBytes: 16 });
      await expect(storage.guardar(Buffer.from('%PDF-'))).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
      for (const bytes of [Buffer.from('no es un archivo'), Buffer.alloc(17)]) {
        await expect(storage.guardar(bytes)).rejects.toHaveProperty('code',
          process.platform === 'win32' ? 'NO_DISPONIBLE' : 'INVALIDO');
      }
      expect(await fs.readdir(directory)).toEqual([]);
    } finally {
      await fs.rmdir(directory);
    }
  });
  test('el límite absoluto de 10 MiB no habilita ninguna escritura', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bm-comprobantes-limite-'));
    try {
      for (const maxBytes of [10 * 1024 * 1024, 10 * 1024 * 1024 + 1]) {
        const storage = createComprobantesLocal({ directory, maxBytes });
        await expect(storage.guardar(Buffer.from('%PDF-'))).rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
      }
      expect(await fs.readdir(directory)).toEqual([]);
    } finally {
      await fs.rmdir(directory);
    }
  });
  test('no escribe mediante un directorio público ni mediante una ruta inexistente', async () => {
    for (const directory of [process.cwd(), path.resolve(os.tmpdir(), 'bm-ruta-inexistente', 'destino')]) {
      await expect(createComprobantesLocal({ directory, maxBytes: 1024 }).guardar(Buffer.from('%PDF-')))
        .rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
    }
  });
  if (process.platform === 'win32') {
    test('Windows permanece cerrado sin verificación de ACL', async () => {
      await expect(createComprobantesLocal({ directory: 'C:\\privado', maxBytes: 100 }).guardar(Buffer.from('%PDF-')))
        .rejects.toMatchObject({ code: 'NO_DISPONIBLE' });
    });
  }
});
