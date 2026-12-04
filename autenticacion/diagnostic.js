'use strict';

// Solo códigos conocidos: nunca registrar mensajes SQL, parámetros, identidades,
// cabeceras, claves o contraseñas. `detail` admite únicamente un entero acotado
// (por ejemplo, la longitud en bytes de una contraseña), nunca texto libre.
const CODES = new Set(['ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_NO_SUCH_TABLE',
  'ER_BAD_FIELD_ERROR', 'ER_PARSE_ERROR', 'ER_CHECK_CONSTRAINT_VIOLATED',
  'ER_DUP_ENTRY', 'ER_LOCK_WAIT_TIMEOUT', 'ER_LOCK_DEADLOCK', 'ER_TRUNCATED_WRONG_VALUE',
  'ER_WRONG_VALUE', 'ER_DATA_TOO_LONG', 'ER_NO_DEFAULT_FOR_FIELD', 'ECONNREFUSED',
  'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ACQUIRE', 'BEGIN', 'WORK',
  'WORK_UNCERTAIN', 'WORK_PENDING', 'COMMIT_UNKNOWN']);

function diagnostic(stage, error, detail) {
  if (process.env.NODE_ENV !== 'development' || process.env.AUTH_LOCAL_LOOPBACK_ONLY !== 'true') return;
  const safeStage = typeof stage === 'string' && /^[a-z_]{1,40}$/.test(stage) ? stage : 'desconocida';
  const code = error && typeof error.code === 'string' && CODES.has(error.code) ? error.code : 'SIN_CODIGO';
  const extra = Number.isInteger(detail) && detail >= 0 && detail <= 4096 ? ` detalle=${detail}` : '';
  console.warn(`[Auth RF-01] etapa=${safeStage} codigo=${code}${extra}`);
}

module.exports = { diagnostic };
