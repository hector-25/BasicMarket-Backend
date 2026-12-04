'use strict';

// Restablecimiento manual de la contraseña de una cuenta de CLIENTE.
// - No crea cuentas ni cambia roles, correo, estado o intentos de login.
// - Solo actualiza el hash bcrypt y la fecha de cambio de esa credencial.
// - La contraseña se escribe de forma oculta y nunca se imprime ni se registra.
// - Exige confirmación explícita antes de escribir.
// - No abre el registro público ni se usa desde la aplicación en marcha.
//
// Uso:
//   node --env-file-if-exists=.env scripts/restablecer-contrasena.js

const readline = require('readline');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const { configuration } = require('../autenticacion/repositories/database');
const { BCRYPT_COST } = require('../autenticacion/config/security');
const { passwordPolicy } = require('../autenticacion/services/password-policy');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  let connection;
  try {
    const options = configuration(process.env);
    options.timezone = 'Z';
    connection = await mysql.createConnection(options);

    const correo = (await ask('Correo del cliente: ')).toLowerCase();
    if (!EMAIL.test(correo) || correo.length > 254) throw new Error('Correo inválido.');

    const [rows] = await connection.execute(
      'SELECT u.id, r.codigo AS rol FROM usuarios u JOIN roles r ON r.id = u.rol_id WHERE u.correo_normalizado = ?',
      [correo]);
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error('La cuenta no existe o es ambigua.');
    const cuenta = rows[0];
    if (cuenta.rol !== 'cliente') throw new Error('Este script solo restablece cuentas con rol cliente.');

    const contrasena = await askHidden('Contraseña nueva (no se muestra): ');
    const repetida = await askHidden('Repite la contraseña nueva: ');
    if (contrasena !== repetida) throw new Error('Las contraseñas no coinciden.');
    if (!passwordPolicy(contrasena)) {
      throw new Error('La contraseña debe tener al menos 12 caracteres, como máximo 72 bytes, una letra y un número.');
    }
    const confirmacion = await ask(`Escribe CONFIRMAR para cambiar la contraseña de ${correo}: `);
    if (confirmacion !== 'CONFIRMAR') throw new Error('Cancelado: no se modificó nada.');

    const hash = await bcrypt.hash(contrasena, BCRYPT_COST);
    const at = new Date();
    await connection.beginTransaction();
    const [result] = await connection.execute(
      'UPDATE credenciales SET hash_bcrypt = ?, cambiado_en = ? WHERE usuario_id = ?',
      [hash, at, cuenta.id]);
    if (!result || result.affectedRows !== 1) throw new Error('No se actualizó la credencial.');
    await connection.execute(
      `INSERT INTO auditoria_autenticacion
         (actor_usuario_id, sujeto_usuario_id, accion, resultado, motivo, correlacion_id, ocurrido_en)
       VALUES (NULL, ?, 'contrasena_restablecida', 'exito', ?, NULL, ?)`,
      [cuenta.id, `rol:${cuenta.rol};manual`, at]);
    await connection.commit();

    console.log(`Contraseña restablecida para ${correo} (id ${cuenta.id}).`);
    console.log('Los intentos fallidos previos no se borran: espera a que expire la ventana de 15 minutos antes de iniciar sesión.');
  } catch (error) {
    if (connection) { try { await connection.rollback(); } catch (_) { /* sin detalle */ } }
    console.error(`No se pudo restablecer: ${error.message}`);
    process.exitCode = 1;
  } finally {
    if (connection) { try { await connection.end(); } catch (_) { /* sin detalle */ } }
  }
}

main();
