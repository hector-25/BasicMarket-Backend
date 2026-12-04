'use strict';

const mysqlCodes = new Set(['ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR',
  'ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_TABLEACCESS_DENIED_ERROR', 'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_PARSE_ERROR', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST']);

function createDiagnostics(env, log = console.error) {
  return (category, code) => {
    if (env.NODE_ENV !== 'development') return;
    const categories = new Set(['CONFIG', 'REPOSITORIO', 'MYSQL', 'SESION']);
    const codes = new Set(['FLAG', 'ENTORNO', 'HOST', 'DB_USER_AUSENTE', 'DB_USER_INVALIDO',
      'USUARIO_CATALOGO_INVALIDO', 'USUARIO_ROOT', 'USUARIO_REUTILIZADO', 'PASSWORD_AUSENTE',
      'AUTH_OPCIONAL_VACIO', 'AUTH_OPCIONAL_INVALIDO', 'NO_INICIALIZADO', 'DEPENDENCIA', 'RESPUESTA_INVALIDA', 'SIN_CODIGO']);
    if (!categories.has(category)) return;
    const safeCode = codes.has(code) || (category === 'MYSQL' && mysqlCodes.has(code)) ? code : 'SIN_CODIGO';
    log(`[Catálogo RF-02] categoria=${category} codigo=${safeCode}`);
  };
}

module.exports = { createDiagnostics };
