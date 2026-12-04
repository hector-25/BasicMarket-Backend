'use strict';

// Preparación aislada: el driver inyectado es frontera de confianza, no evidencia
// de que la conexión sea física ni de que el servidor no tenga transacción previa.
// Compartir la identidad entre proveedores del módulo evita prestar dos veces el
// mismo objeto incluso si se construyen varias instancias del proveedor.
const seen = new WeakSet();
function createExclusivePhysicalProvider({ driver, timeoutMs } = {}) {
  const failure = () => new Error('Proveedor no disponible');
  if (!driver || ['open', 'configureUtcIsolation', 'verifyState'].some((m) => typeof driver[m] !== 'function') ||
      !Number.isInteger(timeoutMs) || timeoutMs <= 0) throw failure();
  return Object.freeze({
    async acquire() {
      let expired = false;
      let connection;
      let destroyed = false;
      let timer;
      function destroy() {
        if (!connection || destroyed) return;
        destroyed = true;
        try { connection.destroy(); } catch (_) { /* no reutilizar */ }
      }
      const work = Promise.resolve().then(() => driver.open()).then(async (value) => {
        connection = value;
        if (!connection || (typeof connection !== 'object' && typeof connection !== 'function') ||
            typeof connection.destroy !== 'function') throw failure();
        if (seen.has(connection)) { destroy(); throw failure(); }
        seen.add(connection);
        if (expired || ['beginTransaction', 'commit', 'rollback', 'execute'].some((m) => typeof connection[m] !== 'function')) throw failure();
        await driver.configureUtcIsolation(connection);
        if (expired) throw failure();
        if (await driver.verifyState(connection) !== true || expired) throw failure();
        return Object.freeze({ connection, cleanExclusiveUtc: true, destroy,
          release() { destroy(); } });
      }).catch(() => { destroy(); throw failure(); });
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => { expired = true; destroy(); reject(failure()); }, timeoutMs);
      });
      try { return await Promise.race([work, timeout]); }
      catch (_) { throw failure(); }
      finally { clearTimeout(timer); }
    }
  });
}

module.exports = { createExclusivePhysicalProvider };
