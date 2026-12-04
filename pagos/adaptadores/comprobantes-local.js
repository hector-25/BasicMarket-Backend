'use strict';

const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const unavailable = () => Object.assign(new Error('Almacenamiento no disponible'), { code: 'NO_DISPONIBLE' });
const MAX_BYTES = 10 * 1024 * 1024;
// Las firmas no garantizan un archivo válido ni seguro: no habilitar escritura.
// Preparación manual, no una habilitación: un administrador debe ubicar el
// directorio fuera de rutas públicas, restringir sus ACL y las de sus ancestros
// a identidades confiables, y comprobar también herencia, enlaces y respaldos.
// No modificamos ni verificamos ACL de Windows; una declaración manual no basta
// para abrir el servicio. En POSIX los bits de modo tampoco prueban ausencia de
// ACL adicionales, ni impiden carreras de sustitución de rutas (falta openat).
// Antes de habilitar se requieren verificaciones efectivas independientes, análisis
// integral y tratamiento seguro del contenido activo/malicioso. No ejecutar ni
// servir inline el archivo; propiedad y autorización corresponden a otra capa.
// Una escritura interrumpida puede dejar un parcial: aislarlo y reconciliarlo
// manualmente; no existe recuperación ni limpieza automática implementada.
const VALIDACION_INTEGRAL_DISPONIBLE = false;

// Firmas de formato, no validación integral ni análisis de malware.
function firma(bytes) {
  if (!Buffer.isBuffer(bytes)) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes[3] !== 0) return 'jpeg';
  if (bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) return 'pdf';
  return null;
}

function createComprobantesLocal({ directory, maxBytes } = {}) {
  async function guardar(bytes) {
    // Node no expone openat para fijar cada directorio frente a sustituciones;
    // en Windows tampoco verificamos ACL. No operar en esas condiciones.
    if (process.platform === 'win32' || typeof process.getuid !== 'function' || !constants.O_NOFOLLOW ||
        typeof directory !== 'string' || !path.isAbsolute(directory) ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_BYTES) throw unavailable();
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > maxBytes || !firma(bytes)) {
      const error = new Error('Archivo inválido');
      error.code = 'INVALIDO';
      throw error;
    }
    if (!VALIDACION_INTEGRAL_DISPONIBLE) throw unavailable();
    const target = path.resolve(directory);
    const relative = path.relative(process.cwd(), target);
    if (!relative || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) throw unavailable();
    try {
      // Todos los ancestros deben estar protegidos contra escritura de terceros.
      let current = target;
      while (true) {
        const stat = await fs.lstat(current);
        if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o022) ||
            (stat.uid !== 0 && stat.uid !== process.getuid())) throw unavailable();
        if (current === target && (stat.uid !== process.getuid() || (stat.mode & 0o077))) throw unavailable();
        const parent = path.dirname(current);
        if (parent === current) break;
        current = parent;
      }
      const id = randomUUID();
      const file = path.join(target, id);
      const handle = await fs.open(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally { await handle.close(); }
      return { id };
    } catch (_) { throw unavailable(); }
  }
  return Object.freeze({ guardar });
}

module.exports = { createComprobantesLocal, firma };
