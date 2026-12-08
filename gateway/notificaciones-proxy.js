'use strict';

const { createAuthorization } = require('../catalogo/authorization');

// Proxy público: solo el cliente autenticado consulta su propio historial. El
// servicio de Notificaciones filtra por el cliente de la sesión.
function createNotificacionesProxy({ port = 4005, gatewayPort = 4000, origins = [], fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Puerto inválido');
  const authorize = createAuthorization({ gatewayPort, origins, fetchImpl });
  const clienteRead = authorize(['cliente']);
  return (req, res) => {
    const path = req.path.replace(/\/+$/, '') || '/';
    if (req.method !== 'GET' || path !== '/') return res.status(503).json({ error: 'Servicio no disponible' });
    return clienteRead(req, res, async () => {
      const headers = {};
      for (const name of ['cookie', 'origin']) if (req.get(name)) headers[name] = req.get(name);
      try {
        const response = await fetchImpl(`http://127.0.0.1:${port}/api/notificaciones`, {
          method: 'GET', headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000)
        });
        res.set('Cache-Control', 'no-store');
        return res.status(response.status).type('application/json').send(await response.text());
      } catch (_) { return res.status(503).json({ error: 'Servicio no disponible' }); }
    });
  };
}

// Puerta interna: Pedidos para eventos y Autenticación para correos de códigos.
// Cada ruta exige el emisor HMAC que le corresponde; sin token válido no se
// reenvía ningún cuerpo.
function createNotificacionesInternoProxy({ port = 4005, serviceAuth, authServiceAuth = null, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof fetchImpl !== 'function' ||
      !serviceAuth || typeof serviceAuth.valid !== 'function') throw new Error('Configuración interna inválida');
  return (req, res) => {
    if (req.method !== 'POST') return res.status(503).json({ error: 'Servicio no disponible' });
    const path = req.path.replace(/\/+$/, '');
    const token = req.get('x-service-token');
    let destino = null;
    let verificador = null;
    if (path === '/notificaciones/eventos') {
      destino = '/api/notificaciones/interno/eventos';
      verificador = serviceAuth;
    } else if (path === '/notificaciones/correo-auth' && authServiceAuth &&
        typeof authServiceAuth.valid === 'function') {
      destino = '/api/notificaciones/interno/correo-auth';
      verificador = authServiceAuth;
    } else {
      return res.status(503).json({ error: 'Servicio no disponible' });
    }
    if (!verificador.valid(token, { replay: false })) return res.status(401).json({ error: 'No autorizado' });
    return fetchImpl(`http://127.0.0.1:${port}${destino}`, {
      method: 'POST', headers: { 'x-service-token': token, 'content-type': 'application/json' },
      body: JSON.stringify(req.body === undefined ? {} : req.body),
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000)
    }).then(async (response) => {
      res.set('Cache-Control', 'no-store');
      return res.status(response.status).type('application/json').send(await response.text());
    }).catch(() => res.status(503).json({ error: 'Servicio no disponible' }));
  };
}

module.exports = { createNotificacionesProxy, createNotificacionesInternoProxy };
