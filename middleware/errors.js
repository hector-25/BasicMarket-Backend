'use strict';

function notFound(req, res) {
  res.status(404).json({ error: 'Ruta no encontrada' });
}

function serverError(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ error: 'Datos inválidos' });
  }
  return res.status(500).json({ error: 'Error interno del servidor' });
}

module.exports = { notFound, serverError };
