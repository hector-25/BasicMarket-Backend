'use strict';

const { createAuthRuntime, parseCookies } = require('../autenticacion/runtime');

const JWT_KEY = Buffer.alloc(32, 5).toString('base64url');
const CODE_KEY = Buffer.alloc(32, 6).toString('base64url');
const fakePool = {
  getConnection: async () => { throw new Error('sin base en pruebas'); },
  end: async () => {}
};

function env(overrides = {}) {
  return {
    NODE_ENV: 'development',
    AUTH_RF01_ENABLED: 'true',
    AUTH_JWT_KEY: JWT_KEY,
    AUTH_JWT_ISSUER: 'basicmarket-auth',
    AUTH_JWT_AUDIENCE: 'basicmarket-web',
    AUTH_CODE_KEY: CODE_KEY,
    AUTH_CODE_KEY_VERSION: '1',
    AUTH_LOCAL_LOOPBACK_ONLY: 'true',
    AUTH_REGISTRO_CLIENTE_CANDIDATO: 'true',
    DB_REGISTRATION_USER: 'bm_auth_registro',
    DB_REGISTRATION_PASSWORD: 'clave-de-prueba',
    AUTH_DEV_EMAIL_OUTBOX: './.dev-outbox/pruebas.jsonl',
    AUTH_RECUPERACION_CANDIDATA: 'true',
    AUTH_VERIFICACION_EMAIL_CANDIDATA: 'true',
    ...overrides
  };
}

function runtime(overrides = {}, dependencies = {}) {
  return createAuthRuntime(env(overrides), {
    createPool: () => fakePool,
    createRegistrationPool: () => fakePool,
    passwordVerifier: { verify: jest.fn().mockResolvedValue(true) },
    mailer: { available: true, send: jest.fn().mockResolvedValue() },
    ...dependencies
  });
}

describe('composición RF-01 del MVP', () => {
  it('permanece cerrada sin habilitación explícita', () => {
    expect(createAuthRuntime({ AUTH_RF01_ENABLED: 'false' })).toBeNull();
    expect(createAuthRuntime({})).toBeNull();
  });

  it('permanece cerrada si la configuración es inválida', () => {
    expect(runtime({ AUTH_JWT_KEY: 'corta' })).toBeNull();
    expect(runtime({ AUTH_JWT_ISSUER: '' })).toBeNull();
  });

  it('no bloquea la composición por falta de clave de códigos, pero cierra recuperación', async () => {
    const service = runtime({ AUTH_CODE_KEY: '' });
    expect(service).not.toBeNull();
    expect((await service.confirmEmail({ body: {} })).status).toBe(503);
    expect((await service.requestRecovery({ body: {} })).status).toBe(503);
    await service.close();
  });

  it('valida la entrada antes de tocar la base', async () => {
    const service = runtime();
    expect(service).not.toBeNull();
    await expect(service.login({ body: { correo: 'x', contrasena: 'y', extra: true } })).resolves.toEqual(
      expect.objectContaining({ status: 400 })
    );
    await expect(service.register({ body: { correo: 'ana@example.test', contrasena: 'Clave1234' } })).resolves.toEqual(
      expect.objectContaining({ status: 503 })
    );
    await expect(service.register({
      body: {
        nombre: 'Ana', apellido: 'Pérez', correo: 'ana@example.test', telefono: '0999999999',
        contrasena: 'Clave1234', rol: 'administrador'
      }
    })).resolves.toEqual(expect.objectContaining({ status: 503 }));
    await expect(service.confirmEmail({ body: { codigo: '12' } })).resolves.toEqual(
      expect.objectContaining({ status: 400 })
    );
    await service.close();
  });

  it('falla cerrado (503) si la base no responde', async () => {
    const service = runtime();
    const result = await service.login({ body: { correo: 'ana@example.test', contrasena: 'Clave1234' } });
    expect(result).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
    await service.close();
  });

  it('sin cookie de sesión no autoriza y exige CSRF para renovar', async () => {
    const service = runtime();
    expect(await service.session({})).toEqual({ status: 401, body: { error: 'Sesión inválida' } });
    expect(await service.refresh({})).toEqual({ status: 403, body: { error: 'Solicitud inválida' } });
    expect(await service.logout({})).toEqual({ status: 403, body: { error: 'Solicitud inválida' } });
    await service.close();
  });

  it('mantiene el registro cerrado sin identidad de registro', async () => {
    const service = runtime({ AUTH_REGISTRO_CLIENTE_CANDIDATO: 'false' });
    expect(service.registrationEnabled).toBe(false);
    const result = await service.register({
      body: {
        nombre: 'Ana', apellido: 'Pérez', correo: 'ana@example.test',
        telefono: '0999999999', contrasena: 'Clave1234'
      }
    });
    expect(result.status).toBe(503);
    await service.close();
  });

  it('mantiene recuperación y verificación cerradas sin sus flags', async () => {
    const service = runtime({ AUTH_RECUPERACION_CANDIDATA: 'false', AUTH_VERIFICACION_EMAIL_CANDIDATA: 'false' });
    expect((await service.requestRecovery({ body: { correo: 'ana@example.test' } })).status).toBe(503);
    expect((await service.confirmRecovery({ body: {} })).status).toBe(503);
    expect((await service.resendEmail({})).status).toBe(503);
    expect((await service.confirmEmail({ body: { codigo: '123456' } })).status).toBe(503);
    expect((await service.estadoVerificacion({})).status).toBe(503);
    await service.close();
  });

  it('exige CSRF y sesión para la verificación autenticada', async () => {
    const service = runtime();
    expect(await service.confirmEmail({ body: { codigo: '123456' } })).toEqual(
      { status: 403, body: { error: 'Solicitud inválida' } }
    );
    expect(await service.resendEmail({})).toEqual(
      { status: 403, body: { error: 'Solicitud inválida' } }
    );
    expect(await service.estadoVerificacion({})).toEqual(
      { status: 401, body: { error: 'Sesión inválida' } }
    );
    await service.close();
  });

  it('parsea solo cookies de la aplicación', () => {
    expect(parseCookies('bm_access=a; bm_csrf=b; otra=c')).toEqual({ bm_access: 'a', bm_csrf: 'b' });
    expect(parseCookies(undefined)).toEqual({});
  });
});
