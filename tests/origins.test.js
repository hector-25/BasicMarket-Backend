'use strict';

const { readOrigins } = require('../config/origins');

test('combina web y móvil y descarta comodines o entradas inválidas', () => {
  expect(readOrigins({ WEB_ORIGIN: 'http://localhost:3000', MOVIL_ORIGIN: 'basicmarket://movil' }))
    .toEqual(['http://localhost:3000', 'basicmarket://movil']);
  expect(readOrigins({ WEB_ORIGIN: ' http://localhost:3000 , https://admin.example.com ' }))
    .toEqual(['http://localhost:3000', 'https://admin.example.com']);
  expect(readOrigins({ WEB_ORIGIN: '*', MOVIL_ORIGIN: 'no valido' })).toEqual([]);
  expect(readOrigins({})).toEqual([]);
  expect(readOrigins({ WEB_ORIGIN: `https://a.example.com/${'x'.repeat(200)}` })).toEqual([]);
});
