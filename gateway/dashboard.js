'use strict';

// El montaje debe autenticar y autorizar al administrador antes de este handler.
// Las lecturas vuelven a pasar por Gateway con la sesión original, no por DB.
function createDashboard({ gatewayPort = 4000, fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  if (!Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 ||
      typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error('Configuración inválida');
  }

  async function read(path, headers, select) {
    const controller = new AbortController();
    let timer;
    try {
      return await Promise.race([
        (async () => {
          const response = await fetchImpl(`http://127.0.0.1:${gatewayPort}${path}`, {
            method: 'GET', headers, redirect: 'error', cache: 'no-store', signal: controller.signal
          });
          if (response.status !== 200) return null;
          const body = await response.json();
          return select(body);
        })(),
        new Promise((resolve) => { timer = setTimeout(() => { controller.abort(); resolve(null); }, timeoutMs); })
      ]);
    } catch (_) { return null; } finally { clearTimeout(timer); }
  }

  const items = (body) => body && Array.isArray(body.items) && body.items.every((item) => item && typeof item === 'object' && !Array.isArray(item)) ? body.items : null;
  const count = (key) => (body) => {
    const value = body && body[key];
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  };

  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const headers = {};
    for (const name of ['cookie', 'origin', 'x-csrf-token']) if (req.get(name)) headers[name] = req.get(name);
    const [productos, stockBajo, pedidosRecientes, usuarios, pedidos, pagosConfirmados] = await Promise.all([
      read('/api/catalogo/productos?incluir_inactivos=1', headers, items),
      read('/api/catalogo/productos?bajo=1', headers, items),
      read('/api/pedidos', headers, items),
      read('/api/admin/usuarios/resumen', headers, count('total')),
      read('/api/pedidos/resumen', headers, count('totalPedidos')),
      read('/api/pagos/resumen', headers, count('pagosConfirmados'))
    ]);
    return res.json({
      productos: productos === null ? null : productos.length,
      usuarios,
      pedidos,
      pagosConfirmados,
      pedidosRecientes,
      stockBajo
    });
  };
}

module.exports = { createDashboard };
