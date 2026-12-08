'use strict';

const { crearServicioBloqueoCandidato } = require('./composicion-bloqueo-candidata');

test('composición candidata permanece apagada salvo true explícito', () => {
  for (const valor of [undefined, 'false', 'TRUE', '1']) {
    expect(crearServicioBloqueoCandidato({ env: { RF03_BLOQUEO_CARRITO_CANDIDATO: valor } })).toBeNull();
  }
});

test('composición exige sus dependencias y no inicia parcialmente', () => {
  expect(() => crearServicioBloqueoCandidato({ env: { RF03_BLOQUEO_CARRITO_CANDIDATO: 'true' } })).toThrow('Configuración inválida');
});
