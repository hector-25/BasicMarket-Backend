'use strict';

const { createRecoveryRepository } = require('../autenticacion/repositories/recovery');
const { createVerificationRepository } = require('../autenticacion/repositories/verification');

const AT = new Date('2026-12-06T12:00:00.000Z');

function fakeConnection(handler) {
  const calls = [];
  const connection = {
    calls,
    beginTransaction: jest.fn().mockResolvedValue(),
    commit: jest.fn().mockResolvedValue(),
    rollback: jest.fn().mockResolvedValue(),
    release: jest.fn(),
    destroy: jest.fn(),
    execute: jest.fn(async (sql, params) => {
      calls.push({ sql, params });
      return handler(sql, params);
    })
  };
  return connection;
}

function repository(factory, connection) {
  return factory({ getConnection: async () => connection, now: () => AT });
}

const usuario = { id: 1, correo_normalizado: 'ana@example.test', correo_verificado_en: AT, habilitado: 1 };
const usuarioSinVerificar = { id: 1, correo_normalizado: 'ana@example.test', correo_verificado_en: null, habilitado: 1 };

describe('límites de envío de recuperación', () => {
  function recoveryWith(recent) {
    const connection = fakeConnection((sql) => {
      if (/FROM usuarios/.test(sql)) return [[usuario]];
      if (/FROM envios_recuperacion/.test(sql)) return [[recent]];
      if (/INSERT INTO recuperaciones_contrasena/.test(sql)) return [{ affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    });
    return { connection, repo: repository(createRecoveryRepository, connection) };
  }

  const request = (repo) => repo.request({
    correo: 'ana@example.test', id: 'a'.repeat(32), secretoHmac: Buffer.alloc(32, 2),
    claveVersion: 1, expiraEn: new Date(AT.getTime() + 15 * 60 * 1000)
  });

  it('bloquea el reenvío dentro de los 60 segundos', async () => {
    const { repo, connection } = recoveryWith({ total: 1, ultimo: new Date(AT.getTime() - 30000) });
    await expect(request(repo)).resolves.toEqual({ sent: false });
    expect(connection.calls.some((c) => /INSERT INTO recuperaciones_contrasena/.test(c.sql))).toBe(false);
  });

  it('permite el quinto envío de la hora y bloquea el sexto', async () => {
    const permitido = recoveryWith({ total: 4, ultimo: new Date(AT.getTime() - 120000) });
    await expect(request(permitido.repo)).resolves.toEqual(expect.objectContaining({ sent: true }));
    const bloqueado = recoveryWith({ total: 5, ultimo: new Date(AT.getTime() - 120000) });
    await expect(request(bloqueado.repo)).resolves.toEqual({ sent: false });
  });

  it('bloquea la fila del usuario para serializar solicitudes concurrentes', async () => {
    const { repo, connection } = recoveryWith({ total: 0, ultimo: null });
    await request(repo);
    const bloqueo = connection.calls.find((c) => /FROM usuarios/.test(c.sql));
    expect(bloqueo.sql).toContain('FOR UPDATE');
    const conteo = connection.calls.find((c) => /FROM envios_recuperacion/.test(c.sql));
    expect(conteo.sql).toContain('MAX(solicitado_en)');
  });

  it('no envía a cuentas no verificadas', async () => {
    const connection = fakeConnection((sql) => {
      if (/FROM usuarios/.test(sql)) return [[usuarioSinVerificar]];
      return [{ affectedRows: 1 }];
    });
    const repo = repository(createRecoveryRepository, connection);
    await expect(request(repo)).resolves.toEqual({ sent: false });
  });
});

describe('límites y consumo único de verificación', () => {
  function verificationWith(recent) {
    const connection = fakeConnection((sql) => {
      if (/FROM usuarios WHERE id/.test(sql)) return [[usuarioSinVerificar]];
      if (/FROM usuarios/.test(sql)) return [[usuarioSinVerificar]];
      if (/FROM envios_verificacion/.test(sql)) return [[recent]];
      if (/INSERT INTO verificaciones_email/.test(sql)) return [{ insertId: 9 }];
      return [{ affectedRows: 1 }];
    });
    return { connection, repo: repository(createVerificationRepository, connection) };
  }

  const request = (repo) => repo.request({
    usuarioId: '1', correo: 'ana@example.test', codigoHmac: Buffer.alloc(32, 2),
    claveVersion: 1, expiraEn: new Date(AT.getTime() + 15 * 60 * 1000)
  });

  it('aplica 60 segundos y cinco envíos por hora al usuario autenticado', async () => {
    await expect(request(verificationWith({ total: 2, ultimo: new Date(AT.getTime() - 10000) }).repo))
      .resolves.toEqual({ sent: false });
    await expect(request(verificationWith({ total: 4, ultimo: new Date(AT.getTime() - 90000) }).repo))
      .resolves.toEqual(expect.objectContaining({ sent: true, verificacionId: '9' }));
    await expect(request(verificationWith({ total: 5, ultimo: new Date(AT.getTime() - 90000) }).repo))
      .resolves.toEqual({ sent: false });
  });

  it('no consume dos veces el mismo código', async () => {
    const hmac = Buffer.alloc(32, 7);
    const connection = fakeConnection((sql) => {
      if (/FROM verificaciones_email v JOIN/.test(sql)) {
        return [[{
          id: 5, usuario_id: 1, codigo_hmac: hmac, intentos_fallidos: 0,
          expira_en: new Date(AT.getTime() + 600000)
        }]];
      }
      if (/UPDATE verificaciones_email SET consumido_en/.test(sql)) return [{ affectedRows: 0 }];
      return [{ affectedRows: 1 }];
    });
    const repo = repository(createVerificationRepository, connection);
    await expect(repo.consume({
      usuarioId: '1', correo: 'ana@example.test', codigoHmac: hmac
    })).resolves.toEqual({ ok: false });
    expect(connection.calls.some((c) => /UPDATE usuarios SET correo_verificado_en/.test(c.sql))).toBe(false);
  });
});
