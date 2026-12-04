'use strict';

function health(service) {
  return (req, res) => res.status(200).json({ status: 'ok', service });
}

module.exports = { health };
