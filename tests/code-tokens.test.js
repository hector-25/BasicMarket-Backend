'use strict';

const { createCodeTokens } = require('../autenticacion/services/code-tokens');

const KEY = Buffer.alloc(32, 3);

describe('códigos de verificación y recuperación', () => {
  it('genera códigos de seis dígitos y secretos de 43 caracteres', () => {
    const codes = createCodeTokens({ key: KEY });
    for (let i = 0; i < 50; i += 1) {
      expect(codes.emailCode()).toMatch(/^[0-9]{6}$/);
      expect(codes.recoverySecret()).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });

  it('el HMAC es determinista y separa correo y tipo', () => {
    const codes = createCodeTokens({ key: KEY });
    const a = codes.emailHash('ana@example.test', '123456');
    const b = codes.emailHash('ana@example.test', '123456');
    expect(a.equals(b)).toBe(true);
    expect(a.equals(codes.emailHash('otra@example.test', '123456'))).toBe(false);
    expect(a.equals(codes.recoveryHash('ana@example.test', '123456'))).toBe(false);
    expect(a).toHaveLength(32);
  });

  it('rechaza claves cortas', () => {
    expect(() => createCodeTokens({ key: Buffer.alloc(8) })).toThrow();
  });
});
