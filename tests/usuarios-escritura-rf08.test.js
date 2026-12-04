'use strict';
const { createUsuariosEscritura } = require('../autenticacion/usuarios-escritura');
const { createUsuariosAdmin } = require('../autenticacion/usuarios-admin');

const admin = { id: '1', rol: 'administrador' };
const input = { nombre: 'Ana', apellido: 'Prueba', correo: 'persona@example.invalid', telefono: '0999999999', rol: 'cajero', contrasena: 'Ejemplo123456' };

function fixture() {
  const calls = [];
  const people = new Map([['1', { id: '1', rol: 'administrador', habilitado: 1 }], ['2', { id: '2', rol: 'administrador', habilitado: 1 }]]);
  let tail = Promise.resolve();
  const manager = { run(work) {
    const result = tail.then(() => work({ execute: async (sql, args) => {
      calls.push({ sql, args });
      if (sql.includes("r.codigo='administrador'")) return [[...people.values()].filter((p) => p.rol === 'administrador' && p.habilitado).map((p) => ({ id: p.id }))];
      if (sql.includes('WHERE u.id=? FOR UPDATE')) { const p = people.get(args[0]); return [p ? [{ nombre: 'N', apellido: 'A', telefono: '123456', correo: 'a@example.invalid', ...p }] : []]; }
      if (sql.startsWith('UPDATE usuarios SET')) { people.get(args[4]).habilitado = args[3] ? 1 : 0; return [{ affectedRows: 1 }]; }
      if (sql.startsWith('SELECT id FROM roles')) return [[{ id: 2 }]];
      if (sql.startsWith('SELECT id FROM usuarios')) return [[]];
      if (sql.includes('LAST_INSERT_ID')) return [[{ id: '3' }]];
      return [{ affectedRows: 1 }];
    } }));
    tail = result.catch(() => {}); return result;
  } };
  return { manager, calls, people };
}
test('alta hashea, no devuelve secreto y audita en transacción', async () => {
  const f = fixture(); const hash = jest.fn().mockResolvedValue('hash-de-prueba');
  const result = await createUsuariosEscritura({ manager: f.manager, hash }).crear(admin, input);
  expect(result.status).toBe(201); expect(result.body.usuario).not.toHaveProperty('contrasena');
  expect(hash).toHaveBeenCalledWith(input.contrasena, expect.any(Number));
  expect(f.calls.some((c) => c.sql.includes('INSERT INTO credenciales') && c.args[1] === 'hash-de-prueba')).toBe(true);
  expect(f.calls.find((c) => c.sql.includes('INSERT INTO auditoria_usuarios_admin')).args.join(' ')).not.toContain(input.contrasena);
});
test('valida entrada y admite alta de repartidor', async () => {
  const service = createUsuariosEscritura({ manager: fixture().manager });
  expect((await service.crear(admin, { ...input, contrasena: 'corta' })).status).toBe(400);
  expect((await service.crear(admin, { ...input, rol: 'repartidor' })).status).toBe(201);
  expect((await service.crear({ id: '2', rol: 'cajero' }, input)).status).toBe(403);
});
test('autodeshabilitación denegada, otra baja revoca ambas familias y audita', async () => {
  const f = fixture(); const service = createUsuariosEscritura({ manager: f.manager });
  expect((await service.editar(admin, '1', { habilitado: false, motivo: 'motivo' })).status).toBe(409);
  expect((await service.editar(admin, '2', { habilitado: false, motivo: 'motivo' })).status).toBe(200);
  expect(f.calls.some((c) => c.sql.startsWith('UPDATE sesiones SET'))).toBe(true);
  expect(f.calls.some((c) => c.sql.startsWith('UPDATE renovaciones_sesion'))).toBe(true);
  expect(f.calls.some((c) => c.sql.startsWith('INSERT INTO auditoria_usuarios_admin'))).toBe(true);
});
test('bajas concurrentes serializadas no dejan cero administradores', async () => {
  const f = fixture(); const service = createUsuariosEscritura({ manager: f.manager });
  const result = await Promise.all([service.editar(admin, '2', { habilitado: false, motivo: 'motivo' }),
    service.editar({ id: '2', rol: 'administrador' }, '1', { habilitado: false, motivo: 'motivo' })]);
  expect(result.map((r) => r.status)).toEqual([200, 403]);
  expect([...f.people.values()].filter((p) => p.habilitado).length).toBe(1);
});
test('fallo transaccional no se declara exitoso', async () => {
  const service = createUsuariosEscritura({ manager: { run: async () => { throw new Error('fallo'); } } });
  expect((await service.editar(admin, '2', { nombre: 'N', motivo: 'motivo' })).status).toBe(503);
});
test('resumen usa COUNT completo y rechaza conteos no representables', async () => {
  const pool = { execute: jest.fn().mockResolvedValueOnce([[{ total: '17' }]]).mockResolvedValueOnce([[{ total: '99999999999999999' }]]) };
  const service = createUsuariosAdmin(pool);
  expect((await service.resumen()).body).toEqual({ total: 17 });
  await expect(service.resumen()).rejects.toThrow();
  expect(pool.execute.mock.calls[0][0]).toContain('COUNT(*)');
});
