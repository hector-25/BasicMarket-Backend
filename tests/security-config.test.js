'use strict';

const bcrypt = require('bcrypt');
const security = require('../autenticacion/config/security');

describe('configuración de seguridad aprobada', () => {
  test('constantes exactas y objeto inmutable', () => {
    expect(security.BCRYPT_COST).toBe(12);
    expect(security.ACCESS_TOKEN_TTL_SECONDS).toBe(900);
    expect(security.SESSION_MAX_MS).toBe(8 * 60 * 60 * 1000);
    expect(security.RENEWAL_SECRET_BYTES).toBe(32);
    expect(security.RENEWAL_TTL_MS).toBe(security.SESSION_MAX_MS);
    expect(security.LOGIN_WINDOW_MS).toBe(15 * 60 * 1000);
    expect(security.LOGIN_MAX_ATTEMPTS_PER_EMAIL).toBe(5);
    expect(security.LOGIN_MAX_ATTEMPTS_PER_IP).toBe(30);
    expect(security.CSRF_TOKEN_BYTES).toBe(32);
    expect(security.ACCESS_COOKIE_MAX_AGE_SECONDS).toBe(900);
    expect(Object.isFrozen(security)).toBe(true);
  });

  test('el hash dummy comparte coste con el real por contrato', async () => {
    // Coste 4 solo para velocidad de prueba; nunca se generan hashes de coste 12 aquí.
    const real = await bcrypt.hash('sintetica', 4);
    const dummy = await bcrypt.hash('dummy-sintetico', 4);
    expect(security.bcryptCostOf(real)).toBe(4);
    expect(security.bcryptCostOf(dummy)).toBe(4);
    expect(security.bcryptCostOf(real)).toBe(security.bcryptCostOf(dummy));
    expect(security.BCRYPT_COST).toBe(12);
  });

  test('bcryptCostOf no acepta entradas inválidas', () => {
    for (const value of [null, undefined, 12, '', 'no-es-hash', '$2b$4$corto']) {
      expect(security.bcryptCostOf(value)).toBeNull();
    }
  });
});
