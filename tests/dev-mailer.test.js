'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDevMailer } = require('../autenticacion/services/dev-mailer');

describe('correo simulado de desarrollo', () => {
  let directory;
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-mail-')); });
  afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

  it('no está disponible fuera de development', () => {
    const mailer = createDevMailer({ env: { NODE_ENV: 'production', AUTH_DEV_EMAIL_OUTBOX: path.join(directory, 'x.jsonl') } });
    expect(mailer.available).toBe(false);
  });

  it('escribe el código en el archivo local sin usar la consola', async () => {
    const outbox = path.join(directory, 'emails.jsonl');
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const mailer = createDevMailer({ env: { NODE_ENV: 'development', AUTH_DEV_EMAIL_OUTBOX: outbox } });
    expect(mailer.available).toBe(true);
    await mailer.send({ to: 'ana@example.test', subject: 'Verifica', code: '123456', kind: 'verificacion' });
    const line = JSON.parse(fs.readFileSync(outbox, 'utf8').trim());
    expect(line).toEqual(expect.objectContaining({ to: 'ana@example.test', code: '123456', kind: 'verificacion' }));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
