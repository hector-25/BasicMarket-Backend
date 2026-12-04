'use strict';

// Orígenes aceptados para mutaciones autenticadas. La web declara WEB_ORIGIN y
// la app móvil un origen propio (por ejemplo `basicmarket://movil`). La lista
// se compara literalmente con la cabecera Origin; un comodín no es válido.
const INVALID = /[\s,*]/;

function readOrigins(env = {}) {
  const raw = [env.WEB_ORIGIN, env.MOVIL_ORIGIN]
    .filter((value) => typeof value === 'string' && value.trim())
    .join(',');
  return raw.split(',').map((value) => value.trim())
    .filter((value) => value && !INVALID.test(value) && value.length <= 200);
}

module.exports = { readOrigins };
