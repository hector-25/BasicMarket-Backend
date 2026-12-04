'use strict';

const {
  createAttempts,
  createInMemoryAttemptsStore,
  unavailableStore
} = require('../autenticacion/services/attempts');

const MINUTE = 60 * 1000;

function setup() {
  let now = Date.parse('2026-01-01T00:00:00.000Z');
  const store = createInMemoryAttemptsStore();
  const attempts = createAttempts({ store, now: () => new Date(now) });
  return {
    store,
    attempts,
    advance(ms) { now += ms; },
    get now() { return now; }
  };
}

describe('control de intentos de login', () => {
  test('máximo 5 fallos por correo', async () => {
    const { attempts } = setup();
    const correo = 'alias@ejemplo.test';
    for (let i = 0; i < 4; i += 1) {
      expect(await attempts.check({ correo })).toEqual({ allowed: true });
      await attempts.record({ correo });
    }
    expect(await attempts.check({ correo })).toEqual({ allowed: true });
    await attempts.record({ correo });
    expect(await attempts.check({ correo })).toEqual({ allowed: false });
  });

  test('contadores separados por correo', async () => {
    const { attempts } = setup();
    for (let i = 0; i < 5; i += 1) await attempts.record({ correo: 'a@ejemplo.test' });
    expect(await attempts.check({ correo: 'a@ejemplo.test' })).toEqual({ allowed: false });
    expect(await attempts.check({ correo: 'b@ejemplo.test' })).toEqual({ allowed: true });
  });

  test('máximo 30 fallos por IP y aislamiento entre IP', async () => {
    const { attempts } = setup();
    const ip = '203.0.113.10';
    for (let i = 0; i < 29; i += 1) await attempts.record({ correo: `u${i}@ejemplo.test`, ip });
    expect(await attempts.check({ correo: 'nuevo@ejemplo.test', ip })).toEqual({ allowed: true });
    await attempts.record({ correo: 'u29@ejemplo.test', ip });
    expect(await attempts.check({ correo: 'nuevo@ejemplo.test', ip })).toEqual({ allowed: false });
    expect(await attempts.check({ correo: 'nuevo@ejemplo.test', ip: '203.0.113.11' })).toEqual({ allowed: true });
  });

  test('la ventana de 15 minutos reinicia los contadores', async () => {
    const { attempts, advance } = setup();
    const correo = 'alias@ejemplo.test';
    for (let i = 0; i < 5; i += 1) await attempts.record({ correo, ip: '198.51.100.4' });
    expect(await attempts.check({ correo, ip: '198.51.100.4' })).toEqual({ allowed: false });
    advance(15 * MINUTE + 1);
    expect(await attempts.check({ correo, ip: '198.51.100.4' })).toEqual({ allowed: true });
  });

  test('un acceso correcto limpia el contador del correo', async () => {
    const { attempts } = setup();
    const correo = 'alias@ejemplo.test';
    for (let i = 0; i < 4; i += 1) await attempts.record({ correo });
    await attempts.success({ correo });
    for (let i = 0; i < 4; i += 1) await attempts.record({ correo });
    expect(await attempts.check({ correo })).toEqual({ allowed: true });
    await attempts.record({ correo });
    expect(await attempts.check({ correo })).toEqual({ allowed: false });
  });

  test('sin store aprobado todo rechaza (fail-closed)', async () => {
    const attempts = createAttempts({});
    await expect(attempts.check({ correo: 'a@ejemplo.test' })).rejects.toThrow('Control no disponible');
    await expect(attempts.record({ correo: 'a@ejemplo.test' })).rejects.toThrow('Control no disponible');
    await expect(attempts.success({ correo: 'a@ejemplo.test' })).rejects.toThrow('Control no disponible');
    await expect(unavailableStore.check('x', { from: 0, to: 1 })).rejects.toThrow('Control no disponible');
  });

  test('store o parámetros inválidos no conceden', async () => {
    expect(() => createAttempts({ store: {} })).toThrow('Control no disponible');
    expect(() => createAttempts({ maxPerEmail: 0 })).toThrow('Control no disponible');
    expect(() => createAttempts({ windowMs: -1 })).toThrow('Control no disponible');
    const broken = { check: async () => 'muchos', record: async () => {}, success: async () => {} };
    await expect(createAttempts({ store: broken }).check({ correo: 'a@ejemplo.test' }))
      .rejects.toThrow('Control no disponible');
    const attempts = createAttempts({ store: createInMemoryAttemptsStore() });
    await expect(attempts.check({ correo: '' })).rejects.toThrow('Control no disponible');
    await expect(attempts.check({})).rejects.toThrow('Control no disponible');
  });
});
