'use strict';

const INVALID = { error: 'Datos inválidos' };
const DENIED = { error: 'Credenciales inválidas' };
const UNAVAILABLE = { error: 'Servicio no disponible' };

function validate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).sort().join(',') !== 'contrasena,correo' ||
      typeof body.correo !== 'string' || typeof body.contrasena !== 'string') return null;
  const correo = body.correo.trim().toLowerCase();
  if (correo.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ||
      !body.contrasena || Buffer.byteLength(body.contrasena, 'utf8') > 72) return null;
  return { correo, contrasena: body.contrasena };
}

// `attempts` es opcional: si se omite no se aplica control de intentos. El login real
// exige inyectarlo junto con el resto de dependencias; `unavailableLogin` sigue en 503.
// `context.ip` debe provenir de una fuente de confianza; sin ella solo aplica el límite por correo.
function createLogin({ repository, passwordVerifier, sessionIssuer, attempts }) {
  return async (body, context) => {
    const input = validate(body);
    if (!input) return { status: 400, body: INVALID };
    const ip = context && typeof context.ip === 'string' && context.ip ? context.ip : null;
    try {
      if (attempts) {
        const gate = await attempts.check({ correo: input.correo, ip });
        // Bloqueado por intentos: se deniega sin ejecutar bcrypt para no amplificar la carga.
        if (!gate || gate.allowed !== true) return { status: 401, body: DENIED };
      }
      const user = await repository.findByEmail(input.correo);
      // Comparación siempre ejecutada, con hash nulo si el usuario no existe:
      // el coste de un correo ausente es comparable al de uno real.
      const matched = await passwordVerifier.verify(input.contrasena, user ? user.hash : null);
      if (!user || user.verificado !== true || user.habilitado !== true ||
          !['administrador', 'cajero'].includes(user.rol) || !matched) {
        if (attempts) await attempts.record({ correo: input.correo, ip });
        return { status: 401, body: DENIED };
      }
      const session = await sessionIssuer.issue(user);
      if (!session || typeof session.token !== 'string' || !session.token) throw new Error('Sesión no disponible');
      if (attempts) await attempts.success({ correo: input.correo });
      return { status: 200, body: session };
    } catch (_) {
      return { status: 503, body: UNAVAILABLE };
    }
  };
}

// El adaptador real está bloqueado hasta disponer de sesiones persistentes y revocación.
const unavailableLogin = createLogin({
  repository: { findByEmail: async () => { throw new Error('No implementado'); } },
  passwordVerifier: { verify: async () => { throw new Error('No implementado'); } },
  sessionIssuer: { issue: async () => { throw new Error('No implementado'); } }
});

module.exports = { createLogin, unavailableLogin, validate, INVALID, UNAVAILABLE };
