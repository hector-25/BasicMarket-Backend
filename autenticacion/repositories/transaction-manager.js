'use strict';

const { diagnostic } = require('../diagnostic');

// Aislado: el proveedor debe garantizar exclusividad, sesión limpia, UTC y
// aislamiento acordado; este módulo no conecta ni verifica esas propiedades.
class TransactionError extends Error {
  constructor(code) {
    super('Transacción no disponible');
    this.code = code;
  }
}

function createTransactionManager({ provider, timeoutMs } = {}) {
  if (!provider || typeof provider.acquire !== 'function' ||
      !Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new TransactionError('CONFIG');

  function bounded(promise) {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new TransactionError('TIMEOUT')), timeoutMs);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  function destroy(lease) {
    try { lease.destroy(); } catch (_) { /* nunca devolver al proveedor */ }
  }

  return {
    async run(work) {
      if (typeof work !== 'function') throw new TransactionError('CONFIG');
      let expired = false;
      const acquiring = Promise.resolve().then(() => provider.acquire());
      // Si acquire termina tras el timeout, jamás se presta la conexión tardía.
      acquiring.then((lease) => { if (expired && lease && typeof lease.destroy === 'function') destroy(lease); }, () => {});
      let lease;
      try { lease = await bounded(acquiring); } catch (error) {
        diagnostic('transaccion_adquisicion', error);
        expired = true;
        throw new TransactionError('ACQUIRE');
      }
      if (!lease || typeof lease.destroy !== 'function' || typeof lease.release !== 'function' ||
          lease.cleanExclusiveUtc !== true || !lease.connection ||
          ['beginTransaction', 'commit', 'rollback', 'execute'].some((m) => typeof lease.connection[m] !== 'function')) {
        if (lease && typeof lease.destroy === 'function') destroy(lease);
        throw new TransactionError('PROVIDER');
      }
      const connection = lease.connection;
      try { await bounded(Promise.resolve().then(() => connection.beginTransaction())); } catch (error) {
        diagnostic('transaccion_inicio', error);
        destroy(lease);
        throw new TransactionError('BEGIN');
      }
      let open = true;
      let active = 0;
      const tx = Object.freeze({
        execute(sql, params) {
          if (!open) throw new TransactionError('CLOSED');
          if (active !== 0) throw new TransactionError('CONCURRENT');
          active += 1;
          return Promise.resolve().then(() => connection.execute(sql, params)).catch(error => {
            diagnostic('transaccion_sql', error);
            throw error;
          })
            .finally(() => { active -= 1; });
        }
      });
      let result;
      try {
        result = await bounded(Promise.resolve().then(() => work(tx)));
      } catch (error) {
        diagnostic('transaccion_operacion', error);
        open = false;
        if (active !== 0 || (error instanceof TransactionError && error.code === 'TIMEOUT')) {
          destroy(lease);
          throw new TransactionError('WORK_UNCERTAIN');
        }
        try {
          await bounded(Promise.resolve().then(() => connection.rollback()));
          await bounded(Promise.resolve().then(() => lease.release()));
        } catch (_) { destroy(lease); }
        throw new TransactionError('WORK');
      }
      open = false;
      if (active !== 0) {
        destroy(lease);
        throw new TransactionError('WORK_PENDING');
      }
      try { await bounded(Promise.resolve().then(() => connection.commit())); } catch (error) {
        diagnostic('transaccion_commit_incierto', error);
        destroy(lease);
        throw new TransactionError('COMMIT_UNKNOWN');
      }
      // El commit ya fue confirmado: un fallo de liberación no lo revierte.
      try { await bounded(Promise.resolve().then(() => lease.release())); } catch (_) { destroy(lease); }
      return result;
    }
  };
}

module.exports = { createTransactionManager, TransactionError };
