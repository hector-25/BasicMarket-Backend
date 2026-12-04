'use strict';

// Preparación aislada: no se conecta a HTTP, MySQL, correo ni emite sesiones.
const { INVALID, UNAVAILABLE } = require('./login');

function validateRegistration(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).sort().join(',') !== 'apellido,contrasena,correo,nombre,telefono') return null;
  const { nombre, apellido, telefono, contrasena } = body;
  if ([nombre, apellido, telefono, body.correo, contrasena].some((v) => typeof v !== 'string')) return null;
  const correo = body.correo.trim().toLowerCase();
  const clean = [nombre.trim(), apellido.trim(), telefono.trim()];
  if (clean.some((v) => !v || /[\x00-\x1f\x7f]/.test(v)) ||
      clean[0].length > 100 || clean[1].length > 100 || clean[2].length > 32 ||
      correo.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ||
      Array.from(contrasena).length < 12 || Buffer.byteLength(contrasena, 'utf8') > 72) return null;
  return { nombre: clean[0], apellido: clean[1], telefono: clean[2], correo, contrasena };
}

// El puerto es solo un doble de prueba: no acredita atomicidad ni privilegios.
// No retornar éxito: incluso un commit simulado carece de verificación de esquema,
// límites de abuso, entrega y garantías de privilegios del usuario de aplicación.
function createRegistrationPreparation({ hashPassword, registerTransaction } = {}) {
  if (typeof hashPassword !== 'function' || typeof registerTransaction !== 'function') {
    throw new Error('Registro no disponible');
  }
  return async (body) => {
    const input = validateRegistration(body);
    if (!input) return { status: 400, body: INVALID };
    try {
      const hash = await hashPassword(input.contrasena);
      if (typeof hash !== 'string' || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash)) throw new Error();
      const { contrasena, ...fields } = input;
      await registerTransaction({ ...fields, hash });
    } catch (_) { /* No propagar fallos ni datos sensibles. */ }
    return { status: 503, body: UNAVAILABLE };
  };
}

module.exports = { validateRegistration, createRegistrationPreparation };
