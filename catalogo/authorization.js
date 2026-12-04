'use strict';

const { createCsrf } = require('../autenticacion/http/csrf');

// Componente aislado: no habilita rutas ni acepta identidad de cabeceras.
function createAuthorization({ gatewayPort = 4000, origins = [], fetchImpl = fetch, diagnostic = () => {} } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      !Array.isArray(origins) || typeof fetchImpl !== 'function') throw new Error('Configuración inválida');
  const allowed = new Set(origins);
  const csrf = createCsrf();
  return (roles, write = false) => async (req, res, next) => {
    const cookie = req.get('cookie');
    if (!cookie) return res.status(401).json({ error: 'Sesión inválida' });
    let response;
    try {
      response = await fetchImpl(`http://127.0.0.1:${gatewayPort}/api/auth/session`, {
        method: 'GET', headers: { cookie }, redirect: 'error',
        signal: AbortSignal.timeout(5000), cache: 'no-store'
      });
      if (response.status === 401) return res.status(401).json({ error: 'Sesión inválida' });
      if (response.status !== 200) { diagnostic('SESION', 'DEPENDENCIA'); return res.status(503).json({ error: 'Servicio no disponible' }); }
      const body = await response.json();
      const user = body && body.usuario;
      if (!user || typeof user.id !== 'string' || !/^[1-9][0-9]*$/.test(user.id) || typeof user.rol !== 'string') {
        diagnostic('SESION', 'RESPUESTA_INVALIDA');
        return res.status(503).json({ error: 'Servicio no disponible' });
      }
      if (!roles.includes(user.rol)) return res.status(403).json({ error: 'Acceso denegado' });
      if (write) {
        const tokens = cookie.split(';').map((part) => part.trim()).filter((part) => part.startsWith('bm_csrf='));
        if (!allowed.has(req.get('origin')) || tokens.length !== 1 ||
            !csrf.verify(req.get('x-csrf-token'), tokens[0].slice('bm_csrf='.length))) {
          return res.status(403).json({ error: 'Solicitud inválida' });
        }
      }
      req.catalogoActor = { id: user.id, rol: user.rol };
      return next();
    } catch (_) {
      diagnostic('SESION', 'DEPENDENCIA');
      return res.status(503).json({ error: 'Servicio no disponible' });
    }
  };
}

module.exports = { createAuthorization };
