'use strict';

const express = require('express');
const { health } = require('../controllers/health');

function healthRoutes(service) {
  const router = express.Router();
  router.get('/health', health(service));
  return router;
}

module.exports = { healthRoutes };
