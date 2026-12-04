'use strict';

const { randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
function fail(code) { throw Object.assign(new Error('Operación no disponible'), { code }); }
const AAD = Buffer.from('basicmarket:configuracion-bancaria:v1');
function validar(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).sort().join(',') !== 'banco,numeroCuenta,tipoCuenta,titular') fail('INVALIDO');
  for (const name of ['banco', 'titular']) {
    if (typeof c[name] !== 'string' || c[name] !== c[name].trim() || c[name].length < 1 || c[name].length > 100 || /[\u0000-\u001f\u007f]/.test(c[name])) fail('INVALIDO');
  }
  if (!['ahorros', 'corriente'].includes(c.tipoCuenta) || typeof c.numeroCuenta !== 'string' || !/^[0-9]{4,34}$/.test(c.numeroCuenta)) fail('INVALIDO');
  return { banco: c.banco, titular: c.titular, tipoCuenta: c.tipoCuenta, numeroCuenta: c.numeroCuenta };
}
function createConfiguracionBancaria({ pool, key } = {}) {
  if (!pool || typeof pool.getConnection !== 'function' || typeof key !== 'string' || !/^[a-fA-F0-9]{64}$/.test(key)) throw new Error('Configuración inválida');
  const secret = Buffer.from(key, 'hex');
  function encrypt(value) {
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', secret, iv);
    cipher.setAAD(AAD);
    const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return { iv, data, tag: cipher.getAuthTag() };
  }
  function decrypt(row) {
    try {
      if (!Buffer.isBuffer(row.iv) || row.iv.length !== 12 || !Buffer.isBuffer(row.tag) || row.tag.length !== 16 || !Buffer.isBuffer(row.datos) || row.datos.length > 2048) fail('INTEGRIDAD');
      const cipher = createDecipheriv('aes-256-gcm', secret, row.iv); cipher.setAAD(AAD); cipher.setAuthTag(row.tag);
      return validar(JSON.parse(Buffer.concat([cipher.update(row.datos), cipher.final()]).toString('utf8')));
    } catch (_) { fail('INTEGRIDAD'); }
  }
  async function obtener() {
    const conn = await pool.getConnection();
    try {
      const [rows] = await conn.execute('SELECT iv, tag, datos FROM configuracion_bancaria WHERE id = 1');
      if (rows.length !== 1) fail('NO_DISPONIBLE');
      return decrypt(rows[0]);
    } finally { conn.release(); }
  }
  async function guardar(actor, body) {
    if (!actor || actor.rol !== 'administrador' || typeof actor.id !== 'string' || !/^[1-9][0-9]{0,19}$/.test(actor.id) || BigInt(actor.id) > 18446744073709551615n) fail('DENEGADO');
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'banco,motivo,numeroCuenta,tipoCuenta,titular' ||
        typeof body.motivo !== 'string' || !body.motivo.trim() || body.motivo.length > 255 || /[\u0000-\u001f\u007f]/.test(body.motivo)) fail('INVALIDO');
    const value = validar({ banco: body.banco, titular: body.titular, tipoCuenta: body.tipoCuenta, numeroCuenta: body.numeroCuenta });
    const encrypted = encrypt(value); const conn = await pool.getConnection(); let phase = 'begin';
    try {
      await conn.beginTransaction(); phase = 'work';
      await conn.execute('INSERT INTO configuracion_bancaria (id, iv, tag, datos) VALUES (1, ?, ?, ?) ON DUPLICATE KEY UPDATE iv=VALUES(iv), tag=VALUES(tag), datos=VALUES(datos)', [encrypted.iv, encrypted.tag, encrypted.data]);
      await conn.execute('INSERT INTO auditoria_configuracion_bancaria (actor_id, motivo) VALUES (?, ?)', [actor.id, body.motivo.trim()]);
      phase = 'commit'; await conn.commit(); phase = 'done';
      return value;
    } catch (_) {
      if (phase === 'work') { try { await conn.rollback(); phase = 'rolledback'; } catch (_) {} }
      fail('NO_DISPONIBLE');
    } finally { if (phase === 'done' || phase === 'rolledback') conn.release(); else conn.destroy(); }
  }
  return Object.freeze({ obtener, guardar });
}
module.exports = { createConfiguracionBancaria };
