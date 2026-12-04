'use strict';

// No se monta en el gateway real. check debe validar JWT y estado persistente.
function createRbacPreparation({ check, roles } = {}) {
  const known = Object.freeze(['cliente', 'cajero', 'repartidor', 'administrador']);
  if (typeof check !== 'function' || !Array.isArray(roles) || !roles.length ||
      roles.some((r) => !known.includes(r))) throw new Error('Autorización no disponible');
  const allowed = Object.freeze([...roles]);
  return async (req, res, next) => {
    const header = req.get('authorization');
    const match = typeof header === 'string' && /^Bearer ([^\s]+)$/.exec(header);
    if (!match) return res.status(401).json({ error: 'No autorizado' });
    try {
      const result = await check(match[1], { roles: known });
      if (!result || result.ok !== true || !result.user || !known.includes(result.user.rol) ||
          !(typeof result.user.id === 'string' ||
            (typeof result.user.id === 'number' && Number.isSafeInteger(result.user.id))) ||
          !/^[1-9][0-9]{0,19}$/.test(String(result.user.id)) ||
          typeof result.sessionId !== 'string' || !result.sessionId) return res.status(401).json({ error: 'No autorizado' });
      if (!allowed.includes(result.user.rol)) return res.status(403).json({ error: 'Prohibido' });
      req.auth = Object.freeze({ userId: String(result.user.id), role: result.user.rol, sessionId: result.sessionId });
      return next();
    } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
  };
}
module.exports = { createRbacPreparation };
