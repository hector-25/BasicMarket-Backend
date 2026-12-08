'use strict';

const ID = '[1-9][0-9]{0,19}';
const PATH = new RegExp(`^/auth/repartidores/(${ID})$`);

// Puerta interna Gateway–Auth: reenvía la consulta de repartidor habilitado y
// exige la credencial de servicio emitida por Pedidos. No reenvía cookies.
function createAuthInternoProxy({ port = 4001, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof fetchImpl !== 'function' ||
      !serviceAuth || typeof serviceAuth.valid !== 'function') throw new Error('Configuración interna inválida');
  return (req, res) => {
    const route = PATH.exec(req.path);
    if (!route || req.method !== 'GET') return res.status(503).json({ error: 'Servicio no disponible' });
    const token = req.get('x-service-token');
    if (!serviceAuth.valid(token, { replay: false })) return res.status(401).json({ error: 'No autorizado' });
    return fetchImpl(`http://127.0.0.1:${port}/api/auth/interno/repartidores/${route[1]}`, {
      method: 'GET', headers: { 'x-service-token': token },
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000)
    }).then(async (response) => {
      res.set('Cache-Control', 'no-store');
      return res.status(response.status).type('application/json').send(await response.text());
    }).catch(() => res.status(503).json({ error: 'Servicio no disponible' }));
  };
}

module.exports = { createAuthInternoProxy };
