'use strict';

// Diagnóstico local de SOLO LECTURA.
// - Comprueba si una contraseña coincide con el hash bcrypt almacenado.
// - Nunca imprime la contraseña ni el hash; solo un veredicto.
// - No crea sesiones, no borra intentos y no escribe en la base de datos.
// - Usa la cuenta de la aplicación (`DB_*`), que solo lee lo necesario.
//
// Uso:
//   node --env-file-if-exists=.env scripts/verificar-contrasena.js

const readline = require('readline');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const { configuration } = require('../autenticacion/repositories/database');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FIND = `SELECT u.id, u.habilitado, u.correo_verificado_en, r.codigo AS rol, c.hash_bcrypt
  FROM usuarios u JOIN roles r ON r.id = u.rol_id
  JOIN credenciales c ON c.usuario_id = u.id
  WHERE u.correo_normalizado = ?`;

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

const yes = (value) => (value === 1 || value === true ? 'sí' : 'no');

async function main() {
  let connection;
  try {
    const options = configuration(process.env);
    options.timezone = 'Z';
    connection = await mysql.createConnection(options);

    const correo = (await ask('Correo: ')).toLowerCase();
    if (!EMAIL.test(correo) || correo.length > 254) throw new Error('Correo inválido.');

    const [rows] = await connection.execute(FIND, [correo]);
    if (!Array.isArray(rows) || rows.length === 0) {
      console.log('Cuenta: no existe.');
      process.exitCode = 2;
      return;
    }
    if (rows.length !== 1) throw new Error('Consulta ambigua.');
    const row = rows[0];

    const contrasena = await askHidden('Contraseña a comprobar (no se muestra): ');
    if (Buffer.byteLength(contrasena, 'utf8') > 72) {
      console.log('Contraseña: no comparable (supera 72 bytes).');
      process.exitCode = 2;
      return;
    }

    const coincide = await bcrypt.compare(contrasena, row.hash_bcrypt);
    const coste = Number(String(row.hash_bcrypt).slice(4, 6));
    const verificado = row.correo_verificado_en instanceof Date;

    console.log(`Cuenta: id ${row.id} | rol ${row.rol} | habilitado ${yes(row.habilitado)} | verificado ${verificado ? 'sí' : 'no'}`);
    console.log(`Coste del hash: ${Number.isInteger(coste) ? coste : 'desconocido'}`);
    console.log(`Longitud de la contraseña escrita: ${Buffer.byteLength(contrasena, 'utf8')} bytes`);
    console.log(`Contraseña: ${coincide ? 'COINCIDE' : 'NO COINCIDE'}`);
    process.exitCode = coincide ? 0 : 2;
  } catch (error) {
    console.error(`No se pudo verificar: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (connection) { try { await connection.end(); } catch (_) { /* sin detalle */ } }
  }
}

main();
