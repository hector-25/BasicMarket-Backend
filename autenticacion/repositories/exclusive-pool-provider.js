'use strict';

// Adaptador sin conexión propia: el pool y el comprobador son dependencias confiables.
// El comprobador debe comprobar sesión limpia, UTC y aislamiento, no modificarla
// ni retener la conexión. Una respuesta true es una afirmación externa, no evidencia.
function createExclusivePoolProvider({ pool, verifySession, timeoutMs } = {}) {
  const error = () => new Error('Proveedor no disponible');
  if (!pool || typeof pool.getConnection !== 'function' || typeof verifySession !== 'function' ||
      !Number.isInteger(timeoutMs) || timeoutMs <= 0) throw error();
  const borrowed = new WeakMap();

  function destroy(state) {
    if (!state || state.status === 'destroyed' || state.status === 'released') return;
    state.status = 'destroyed';
    try { state.connection.destroy(); } catch (_) { /* no reutilizar */ }
  }

  return Object.freeze({
    async acquire() {
      let expired = false;
      let state;
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          destroy(state);
          reject(error());
        }, timeoutMs);
      });
      const work = Promise.resolve().then(() => pool.getConnection()).then(async (connection) => {
        if (!connection || (typeof connection !== 'object' && typeof connection !== 'function')) throw error();
        const prior = borrowed.get(connection);
        if (prior && prior.status !== 'released') {
          destroy(prior);
          throw error();
        }
        state = { connection, status: 'checking' };
        borrowed.set(connection, state);
        if (typeof connection.destroy !== 'function') { state.status = 'destroyed'; throw error(); }
        if (expired) { destroy(state); throw error(); }
        if (['release', 'beginTransaction', 'commit', 'rollback', 'execute'].some((m) => typeof connection[m] !== 'function')) {
          destroy(state); throw error();
        }
        const check = verifySession(connection);
        if (!check || typeof check.then !== 'function') { destroy(state); throw error(); }
        if (await check !== true || expired || state.status !== 'checking') { destroy(state); throw error(); }
        state.status = 'leased';
        return Object.freeze({
          connection,
          cleanExclusiveUtc: true,
          release() {
            if (state.status !== 'leased') throw error();
            // El contrato del pool exige release síncrono: no se espera a una
            // liberación incierta que pueda devolver la conexión tardíamente.
            state.status = 'releasing';
            try {
              const result = connection.release();
              if (result && typeof result.then === 'function') {
                Promise.resolve(result).catch(() => {});
                destroy(state);
                throw error();
              }
              state.status = 'released';
            } catch (_) { destroy(state); throw error(); }
          },
          destroy() { destroy(state); }
        });
      }).catch(() => { destroy(state); throw error(); });
      try { return await Promise.race([work, timeout]); }
      catch (_) { throw error(); }
      finally { clearTimeout(timer); }
    }
  });
}

module.exports = { createExclusivePoolProvider };
