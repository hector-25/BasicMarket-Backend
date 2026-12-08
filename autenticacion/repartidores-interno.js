'use strict';

const ID = /^[1-9][0-9]{0,19}$/;

// Consulta interna de Autenticación: Pedidos no lee esta base, solo pregunta si
// una cuenta concreta es un repartidor habilitado. No expone correo ni datos
// personales; la respuesta es un booleano.
function createRepartidoresInterno(pool) {
  if (!pool || typeof pool.execute !== 'function') throw new Error('Repositorio no disponible');
  return Object.freeze({
    async habilitado(id) {
      if (typeof id !== 'string' || !ID.test(id) || BigInt(id) > 18446744073709551615n) {
        return { status: 400, body: { error: 'Datos inválidos' } };
      }
      const [rows] = await pool.execute(
        "SELECT u.habilitado FROM usuarios u JOIN roles r ON r.id=u.rol_id WHERE u.id=? AND r.codigo='repartidor'", [id]);
      if (!Array.isArray(rows) || rows.length !== 1) return { status: 404, body: { error: 'No encontrado' } };
      return { status: 200, body: { habilitado: rows[0].habilitado === 1 || rows[0].habilitado === true } };
    }
  });
}

module.exports = { createRepartidoresInterno };
