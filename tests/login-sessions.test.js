'use strict';

const { createLogin, unavailableLogin } = require('../autenticacion/services/login');

const input = { correo: ' Alias+uno@Ejemplo.test ', contrasena: 'sintetica' };
const user = { id: '7', verificado: true, habilitado: true, rol: 'administrador', hash: 'hash-simulado' };

function setup({ found = user, valid = true, attempts, overrides = {} } = {}) {
  const repository = { findByEmail: jest.fn().mockResolvedValue(found), ...overrides.repository };
  const passwordVerifier = { verify: jest.fn().mockResolvedValue(valid), ...overrides.passwordVerifier };
  const sessionIssuer = { issue: jest.fn().mockResolvedValue({ token: 'sesion-simulada' }), ...overrides.sessionIssuer };
  const service = createLogin({ repository, passwordVerifier, sessionIssuer, attempts });
  return { service, repository, passwordVerifier, sessionIssuer };
}

function attemptsMock(overrides = {}) {
  return {
    check: jest.fn().mockResolvedValue({ allowed: true }),
    record: jest.fn().mockResolvedValue(undefined),
    success: jest.fn().mockResolvedValue(undefined),
    ...overrides
  };
}

describe('comparación dummy y control de intentos en login', () => {
  test('usuario ausente ejecuta igualmente el verificador con hash nulo', async () => {
    const s = setup({ found: null });
    const result = await s.service(input);
    expect(result).toEqual({ status: 401, body: { error: 'Credenciales inválidas' } });
    expect(s.passwordVerifier.verify).toHaveBeenCalledTimes(1);
    expect(s.passwordVerifier.verify).toHaveBeenCalledWith('sintetica', null);
    expect(s.sessionIssuer.issue).not.toHaveBeenCalled();
  });

  test('usuario inhabilitado o con rol no autorizado también compara contraseña', async () => {
    for (const found of [{ ...user, habilitado: false }, { ...user, verificado: false }, { ...user, rol: 'cliente' }]) {
      const s = setup({ found });
      expect(await s.service(input)).toEqual({ status: 401, body: { error: 'Credenciales inválidas' } });
      expect(s.passwordVerifier.verify).toHaveBeenCalledWith('sintetica', 'hash-simulado');
    }
  });

  test('bloqueo por intentos deniega sin consultar repositorio ni bcrypt', async () => {
    const attempts = attemptsMock({ check: jest.fn().mockResolvedValue({ allowed: false }) });
    const s = setup({ attempts });
    const result = await s.service(input, { ip: '203.0.113.7' });
    expect(result).toEqual({ status: 401, body: { error: 'Credenciales inválidas' } });
    expect(attempts.check).toHaveBeenCalledWith({ correo: 'alias+uno@ejemplo.test', ip: '203.0.113.7' });
    expect(s.repository.findByEmail).not.toHaveBeenCalled();
    expect(s.passwordVerifier.verify).not.toHaveBeenCalled();
    expect(attempts.record).not.toHaveBeenCalled();
  });

  test('registra fallo y limpia contador tras éxito', async () => {
    const failed = attemptsMock();
    const denial = setup({ valid: false, attempts: failed });
    expect(await denial.service(input, { ip: '203.0.113.7' })).toMatchObject({ status: 401 });
    expect(failed.record).toHaveBeenCalledWith({ correo: 'alias+uno@ejemplo.test', ip: '203.0.113.7' });
    expect(failed.success).not.toHaveBeenCalled();

    const success = attemptsMock();
    const granted = setup({ attempts: success });
    expect(await granted.service(input, { ip: '203.0.113.7' })).toMatchObject({ status: 200 });
    expect(success.success).toHaveBeenCalledWith({ correo: 'alias+uno@ejemplo.test' });
    expect(success.record).not.toHaveBeenCalled();
  });

  test('sin IP de confianza solo se aplica el límite por correo', async () => {
    const attempts = attemptsMock();
    const s = setup({ attempts });
    await s.service(input);
    expect(attempts.check).toHaveBeenCalledWith({ correo: 'alias+uno@ejemplo.test', ip: null });
  });

  test('sin attempts inyectado no se aplica control de intentos', async () => {
    const s = setup();
    expect(await s.service(input)).toMatchObject({ status: 200 });
  });

  test('fallo del store de intentos devuelve 503 genérico', async () => {
    const checking = setup({ attempts: attemptsMock({ check: jest.fn().mockRejectedValue(new Error('store caído')) }) });
    expect(await checking.service(input)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
    const recording = setup({
      valid: false,
      attempts: attemptsMock({ record: jest.fn().mockRejectedValue(new Error('store caído')) })
    });
    expect(await recording.service(input)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  });

  test('unavailableLogin sigue bloqueado en 503 sin intentos', async () => {
    expect(await unavailableLogin(input)).toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
    expect(await unavailableLogin(input, { ip: '203.0.113.7' }))
      .toEqual({ status: 503, body: { error: 'Servicio no disponible' } });
  });

  test('entrada inválida no consulta intentos ni dependencias', async () => {
    const attempts = attemptsMock();
    const s = setup({ attempts });
    expect(await s.service({ correo: 'invalido', contrasena: 'x' })).toEqual({ status: 400, body: { error: 'Datos inválidos' } });
    expect(attempts.check).not.toHaveBeenCalled();
    expect(s.repository.findByEmail).not.toHaveBeenCalled();
  });
});
