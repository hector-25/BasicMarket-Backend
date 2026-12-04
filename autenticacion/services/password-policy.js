'use strict';

function passwordPolicy(value) {
  return typeof value === 'string' && Array.from(value).length >= 12 &&
    Buffer.byteLength(value, 'utf8') <= 72 && /[A-Za-z]/.test(value) && /[0-9]/.test(value);
}

module.exports = { passwordPolicy };
