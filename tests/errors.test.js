'use strict';

const express = require('express');
const request = require('supertest');
const { serverError } = require('../middleware/errors');

test('no expone detalles de errores internos', async () => {
  const app = express();
  app.get('/fallo', () => { throw new Error('detalle interno'); });
  app.use(serverError);
  const response = await request(app).get('/fallo').expect(500);
  expect(response.body).toEqual({ error: 'Error interno del servidor' });
});
