'use strict';

const { diagnostic } = require('../autenticacion/diagnostic');

test('diagnóstico local solo emite etapa y códigos permitidos, sin mensajes privados', () => {
  const nodeEnv = process.env.NODE_ENV;
  const local = process.env.AUTH_LOCAL_LOOPBACK_ONLY;
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    process.env.NODE_ENV = 'development';
    process.env.AUTH_LOCAL_LOOPBACK_ONLY = 'true';
    diagnostic('transaccion_sql', { code: 'ER_TABLEACCESS_DENIED_ERROR', message: 'contenido sensible' });
    expect(warn).toHaveBeenCalledWith('[Auth RF-01] etapa=transaccion_sql codigo=ER_TABLEACCESS_DENIED_ERROR');
    diagnostic('parametro inseguro', { code: 'contenido sensible' });
    expect(warn).toHaveBeenLastCalledWith('[Auth RF-01] etapa=desconocida codigo=SIN_CODIGO');
    diagnostic('login_clave_no_coincide', null, 18);
    expect(warn).toHaveBeenLastCalledWith('[Auth RF-01] etapa=login_clave_no_coincide codigo=SIN_CODIGO detalle=18');
    diagnostic('login_clave_no_coincide', null, '18');
    expect(warn).toHaveBeenLastCalledWith('[Auth RF-01] etapa=login_clave_no_coincide codigo=SIN_CODIGO');
    process.env.NODE_ENV = 'production';
    diagnostic('transaccion_sql', { code: 'ER_PARSE_ERROR' });
    expect(warn).toHaveBeenCalledTimes(4);
  } finally {
    process.env.NODE_ENV = nodeEnv;
    if (local === undefined) delete process.env.AUTH_LOCAL_LOOPBACK_ONLY;
    else process.env.AUTH_LOCAL_LOOPBACK_ONLY = local;
    warn.mockRestore();
  }
});
