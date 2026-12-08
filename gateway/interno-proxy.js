'use strict';

// Puerta interna del Gateway: solo reenvía reservas al servicio de Catálogo y
// exige la credencial de servicio. No reenvía cookies ni acepta identidad de
// usuario; el cuerpo y el token se conservan para la validación final.
// El Gateway monta este proxy en `/api/interno`, así que `req.path` llega como
// `/catalogo/reservas/...`. El grupo 1 aísla la parte que Catálogo espera, porque
// su ruta real es `/api/catalogo/interno/reservas/...` y no debe duplicarse.
const PATH = /^\/catalogo(\/reservas(?:\/[^/]+){0,3}\/?)$/;

function createInternoProxy({ port = 4002, serviceAuth, fetchImpl = fetch } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || typeof fetchImpl !== 'function' ||
      !serviceAuth || typeof serviceAuth.valid !== 'function') throw new Error('Configuración interna inválida');
  const closed = (res) => res.status(503).json({ error: 'Servicio no disponible' });
  return (req, res) => {
    const route = PATH.exec(req.path);
    if (!route || !['GET', 'POST'].includes(req.method)) return closed(res);
    const token = req.get('x-service-token');
    // La caché de nonces se aplica en Catálogo, destino final de la petición.
    if (!serviceAuth.valid(token, { replay: false })) return res.status(401).json({ error: 'No autorizado' });
    const headers = { 'x-service-token': token };
    const modo = req.get('x-rf03-rechazo-terminal');
    if (modo !== undefined) {
      if (req.method !== 'POST' || !/^\/catalogo\/reservas\/?$/.test(req.path) || modo !== '1') return closed(res);
      headers['x-rf03-rechazo-terminal'] = modo;
    }
    const init = { method: req.method, headers, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) };
    if (req.method === 'POST') {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(req.body === undefined ? {} : req.body);
    }
    const target = `http://127.0.0.1:${port}/api/catalogo/interno${route[1]}`;
    return fetchImpl(target, init).then(async (response) => {
      res.set('Cache-Control', 'no-store');
      return res.status(response.status).type('application/json').send(await response.text());
    }).catch(() => closed(res));
  };
}

module.exports = { createInternoProxy };
