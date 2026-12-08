'use strict';

// El modo candidato aún no se habilita: cualquier valor distinto de false
// explícito o variable ausente cierra las rutas afectadas para evitar operar a
// medias. No tocar ni la configuración efectiva ni las bases automáticamente.
function cierreCandidato(env) {
  return env.RF03_BLOQUEO_CARRITO_CANDIDATO !== undefined && env.RF03_BLOQUEO_CARRITO_CANDIDATO !== 'false';
}

module.exports = { cierreCandidato };
