'use strict';

// Aprovisionamiento manual del personal inicial (administrador/cajero).
// - No contiene contrasenas predeterminadas ni secretos.
// - La contrasena se escribe de forma oculta en una terminal interactiva.
// - Usa la cuenta MySQL `bm_auth_provision` (privilegios limitados).
// - No se ejecuta desde la aplicacion en marcha.
//
// Uso:
//   set DB_PROVISION_USER=bm_auth_provision
//   set DB_PROVISION_PASSWORD=<clave elegida por el operador>
//   node scripts/crear-personal.js

const readline = require('readline');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const { configuration } = require('../autenticacion/repositories/database');
const { BCRYPT_COST } = require('../autenticacion/config/security');
const { passwordPolicy } = require('../autenticacion/services/password-policy');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// El script aprovisiona personal y clientes de prueba. No abre registro
// público: la cuenta existe después de ejecutarlo manualmente con la cuenta de
// aprovisionamiento. 'cliente' solo inicia sesión en la app móvil.
const ROLES = ['administrador', 'cajero', 'cliente'];

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer) => { rl.close(); resolve(answer.trim()); });
  });
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Se requiere una terminal interactiva para la contraseña.'));
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    function cleanup() {
      stdin.setRawMode(wasRaw);
      stdin.pause();
      stdin.removeListener('data', onData);
    }
    function onData(chunk) {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') { cleanup(); process.stdout.write('\n'); resolve(value); return; }
        if (char === '\u0003') { cleanup(); process.stdout.write('\n'); process.exit(130); }
        if (char === '\u007f' || char === '\b') { value = value.slice(0, -1); continue; }
        value += char;
      }
    }
    stdin.on('data', onData);
  });
}

async function main() {
  const env = {
    ...process.env,
    DB_USER: process.env.DB_PROVISION_USER,
    DB_PASSWORD: process.env.DB_PROVISION_PASSWORD
  };
  let connection;
  try {
    const options = configuration(env);
    options.timezone = 'Z';
    connection = await mysql.createConnection(options);

    const correo = (await ask('Correo del usuario: ')).toLowerCase();
    if (!EMAIL.test(correo) || correo.length > 254) throw new Error('Correo inválido.');
    const nombre = await ask('Nombre: ');
    const apellido = await ask('Apellido: ');
    if (!nombre || !apellido || nombre.length > 100 || apellido.length > 100) throw new Error('Nombre inválido.');
    const telefono = await ask('Teléfono: ');
    if (!telefono || telefono.length > 32 || !/^[0-9+() -]+$/.test(telefono)) throw new Error('Teléfono inválido.');
    const rol = (await ask(`Rol (${ROLES.join('/')}): `)).toLowerCase();
    if (!ROLES.includes(rol)) throw new Error('Rol inválido.');
    const contrasena = await askHidden('Contraseña (no se muestra): ');
    const repetida = await askHidden('Repite la contraseña: ');
    if (contrasena !== repetida) throw new Error('Las contraseñas no coinciden.');
    if (!passwordPolicy(contrasena)) throw new Error('La contraseña debe tener al menos 12 caracteres, como máximo 72 bytes, una letra y un número.');

    const hash = await bcrypt.hash(contrasena, BCRYPT_COST);
    await connection.beginTransaction();
    const [roles] = await connection.execute('SELECT id FROM roles WHERE codigo = ?', [rol]);
    if (!Array.isArray(roles) || roles.length !== 1) throw new Error('Rol no encontrado en la base.');
    const [existing] = await connection.execute('SELECT id FROM usuarios WHERE correo_normalizado = ?', [correo]);
    if (Array.isArray(existing) && existing.length > 0) throw new Error('Ese correo ya existe.');

    const at = new Date();
    const [user] = await connection.execute(
      `INSERT INTO usuarios (rol_id, nombre, apellido, correo_normalizado, telefono,
         correo_verificado_en, habilitado, creado_en, actualizado_en)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, ?, ?)`,
      [roles[0].id, nombre, apellido, correo, telefono, at, at, at]);
    await connection.execute(
      'INSERT INTO credenciales (usuario_id, hash_bcrypt, cambiado_en) VALUES (?, ?, ?)',
      [user.insertId, hash, at]);
    await connection.execute(
      `INSERT INTO auditoria_autenticacion
         (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
       VALUES (NULL, ?, 'personal_creado', 'exito', ?, NULL, ?)`,
      [user.insertId, `rol:${rol}`, at]);
    await connection.commit();
    console.log(`Usuario ${correo} creado con rol ${rol}.`);
  } catch (error) {
    if (connection) { try { await connection.rollback(); } catch (_) { /* sin detalle */ } }
    console.error(`No se pudo crear el usuario: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (connection) { try { await connection.end(); } catch (_) { /* sin detalle */ } }
  }
}

main();
