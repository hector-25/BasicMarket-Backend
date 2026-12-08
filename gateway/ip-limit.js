'use strict';

// Barrera de abuso por IP en el Gateway. Es de mejor esfuerzo y vive en memoria
// del proceso: no sustituye los límites persistentes por cuenta que aplica
// Autenticación. Existe porque Auth no confía en la IP del socket (detrás del
// Gateway todas las conexiones llegarían desde 127.0.0.1).
function createIpLimit({ windowMs = 60 * 60 * 1000, max = 20, now = () => Date.now() } = {}) {
  if (!Number.isSafeInteger(windowMs) || windowMs < 1000 ||
      !Number.isSafeInteger(max) || max < 1 || typeof now !== 'function') {
    throw new Error('Límite inválido');
  }
  const hits = new Map();

  function prune(at) {
    for (const [key, times] of hits) {
      const vigentes = times.filter((t) => at - t < windowMs);
      if (vigentes.length) hits.set(key, vigentes);
      else hits.delete(key);
    }
  }

  return Object.freeze({
    allow(key) {
      const id = typeof key === 'string' && key ? key.slice(0, 64) : 'desconocida';
      const at = now();
      const previos = (hits.get(id) || []).filter((t) => at - t < windowMs);
      if (previos.length >= max) { hits.set(id, previos); return false; }
      // Una tabla desmedida indica abuso: se purga y, si sigue llena, se rechaza
      // en lugar de crecer sin límite.
      if (hits.size >= 10000) {
        prune(at);
        if (hits.size >= 10000) return false;
      }
      previos.push(at);
      hits.set(id, previos);
      return true;
    }
  });
}

module.exports = { createIpLimit };
