'use strict';

const bcrypt = require('bcrypt');

// El hash sintético debe generarse fuera de este módulo con un coste medido.
function createPasswordVerifier({ dummyHash }) {
  if (typeof dummyHash !== 'string' || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(dummyHash)) {
    throw new Error('Verificador no disponible');
  }
  return {
    async verify(password, hash) {
      if (typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) return false;
      const present = typeof hash === 'string' && /^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(hash);
      try {
        const matched = await bcrypt.compare(password, present ? hash : dummyHash);
        return present && matched;
      } catch (_) { throw new Error('Verificador no disponible'); }
    }
  };
}

module.exports = { createPasswordVerifier };
