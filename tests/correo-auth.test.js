'use strict';

const express = require('express');
const request = require('supertest');
const { createSmtpMailer } = require('../notificaciones/adaptadores/smtp');
const { plantillaAuth } = require('../notificaciones/plantillas');
const { createCorreoInterno } = require('../autenticacion/services/correo-interno');
const { createIpLimit } = require('../gateway/ip-limit');
const { createServiceAuth } = require('../interno/servicio');
const { createApp: createNotificacionesApp } = require('../notificaciones/app');
const { createNotificacionesInternoProxy } = require('../gateway/notificaciones-proxy');

const SERVICE_KEY = 'k'.repeat(40);

const SMTP = {
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '587',
  SMTP_SECURE: 'false',
  SMTP_USER: 'basicmarketecuador@gmail.com',
  SMTP_PASS: 'clave-de-aplicacion-ficticia',
  MAIL_FROM: 'basicmarketecuador@gmail.com'
};

function fakeNodemailer() {
  const sendMail = jest.fn().mockResolvedValue({ accepted: ['cliente@example.test'] });
  return { createTransport: jest.fn(() => ({ sendMail })), sendMail };
}

describe('correo real de Autenticación por Notificaciones', () => {
  it('exige STARTTLS en el puerto 587 y no acepta TLS implícito', () => {
    const nodemailer = fakeNodemailer();
    expect(() => createSmtpMailer({ env: { ...SMTP, SMTP_PORT: '465' }, nodemailer, plantillaAuth })).toThrow();
    expect(() => createSmtpMailer({ env: { ...SMTP, SMTP_SECURE: 'true' }, nodemailer, plantillaAuth })).toThrow();
    expect(() => createSmtpMailer({ env: { ...SMTP, SMTP_PASS: '' }, nodemailer, plantillaAuth })).toThrow();
    expect(() => createSmtpMailer({ env: SMTP, nodemailer: null, plantillaAuth })).toThrow();
  });

  it('configura requireTLS y envía solo la plantilla cerrada', async () => {
    const nodemailer = fakeNodemailer();
    const mailer = createSmtpMailer({ env: SMTP, nodemailer, plantillaAuth });
    expect(nodemailer.createTransport).toHaveBeenCalledWith(expect.objectContaining({
      host: 'smtp.gmail.com', port: 587, secure: false, requireTLS: true
    }));
    await mailer.enviar({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456' });
    expect(nodemailer.sendMail).toHaveBeenCalledTimes(1);
    const message = nodemailer.sendMail.mock.calls[0][0];
    expect(message).toEqual(expect.objectContaining({
      from: 'basicmarketecuador@gmail.com', to: 'cliente@example.test',
      subject: 'Recupera tu contraseña BasicMarket'
    }));
    expect(message.text).toContain('123456');
    expect(message).not.toHaveProperty('html');
  });

  it('rechaza destinatarios, tipos o códigos fuera del contrato', async () => {
    const nodemailer = fakeNodemailer();
    const mailer = createSmtpMailer({ env: SMTP, nodemailer, plantillaAuth });
    await expect(mailer.enviar({ correo: 'no-es-correo', tipo: 'recuperacion', codigo: '123456' })).rejects.toThrow();
    await expect(mailer.enviar({ correo: 'cliente@example.test', tipo: 'libre', codigo: '123456' })).rejects.toThrow();
    await expect(mailer.enviar({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '12' })).rejects.toThrow();
    expect(nodemailer.sendMail).not.toHaveBeenCalled();
    expect(() => plantillaAuth('otro', '123456')).toThrow();
  });

  it('el cliente interno firma como servicio auth y no envía campos libres', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 202 });
    const cliente = createCorreoInterno({ gatewayPort: 4000, key: 'k'.repeat(40), fetchImpl });
    await cliente.send({ to: 'cliente@example.test', code: '123456', kind: 'verificacion' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:4000/api/interno/notificaciones/correo-auth');
    expect(init.headers['x-service-token']).toMatch(/^v1\.auth\./);
    expect(JSON.parse(init.body)).toEqual({
      correo: 'cliente@example.test', tipo: 'verificacion', codigo: '123456'
    });
    fetchImpl.mockResolvedValue({ status: 502 });
    await expect(cliente.send({ to: 'cliente@example.test', code: '123456', kind: 'verificacion' }))
      .rejects.toMatchObject({ definitivo: true });
    fetchImpl.mockRejectedValue(new Error('timeout de red'));
    await expect(cliente.send({ to: 'cliente@example.test', code: '123456', kind: 'verificacion' }))
      .rejects.toMatchObject({ definitivo: false });
  });
});

describe('ruta interna de correo de Autenticación', () => {
  const authService = () => createServiceAuth({ key: SERVICE_KEY, service: 'auth' });
  const pedidosService = () => createServiceAuth({ key: SERVICE_KEY, service: 'pedidos' });
  const passThrough = () => (req, res, next) => next();

  it('acepta solo el emisor auth y una plantilla cerrada', async () => {
    const auth = authService();
    const mailerAuth = { enviar: jest.fn().mockResolvedValue({ enviado: true }) };
    const app = createNotificacionesApp({ mailerAuth, authServiceAuth: auth, authorize: passThrough });
    const url = '/api/notificaciones/interno/correo-auth';

    await request(app).post(url).set('x-service-token', pedidosService().token())
      .send({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456' }).expect(401);
    await request(app).post(url).set('x-service-token', auth.token())
      .send({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456' }).expect(202);
    await request(app).post(url).set('x-service-token', auth.token())
      .send({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456', asunto: 'libre' }).expect(400);
    await request(app).post(url).set('x-service-token', auth.token())
      .send({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456', extra: 1 }).expect(400);
    expect(mailerAuth.enviar).toHaveBeenCalledTimes(1);
  });

  it('responde 502 sin detalles si el transporte falla', async () => {
    const auth = authService();
    const mailerAuth = { enviar: jest.fn().mockRejectedValue(new Error('smtp caído con detalle privado')) };
    const app = createNotificacionesApp({ mailerAuth, authServiceAuth: auth, authorize: passThrough });
    const response = await request(app).post('/api/notificaciones/interno/correo-auth')
      .set('x-service-token', auth.token())
      .send({ correo: 'cliente@example.test', tipo: 'verificacion', codigo: '123456' }).expect(502);
    expect(JSON.stringify(response.body)).not.toContain('smtp');
  });

  it('permanece cerrada sin mailer real', async () => {
    const app = createNotificacionesApp({ authServiceAuth: authService(), authorize: passThrough });
    await request(app).post('/api/notificaciones/interno/correo-auth')
      .set('x-service-token', authService().token()).send({}).expect(503);
  });

  it('el Gateway enruta solo el token del emisor correcto', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(new Response('{"enviado":true}', {
      status: 202, headers: { 'content-type': 'application/json' }
    }));
    const proxy = createNotificacionesInternoProxy({
      port: 4005, serviceAuth: pedidosService(), authServiceAuth: authService(), fetchImpl
    });
    const app = express();
    app.use('/api/interno', express.json(), proxy);

    await request(app).post('/api/interno/notificaciones/correo-auth')
      .set('x-service-token', pedidosService().token())
      .send({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456' }).expect(401);
    expect(fetchImpl).not.toHaveBeenCalled();

    await request(app).post('/api/interno/notificaciones/correo-auth')
      .set('x-service-token', authService().token())
      .send({ correo: 'cliente@example.test', tipo: 'recuperacion', codigo: '123456' }).expect(202);
    expect(fetchImpl.mock.calls[0][0]).toBe('http://127.0.0.1:4005/api/notificaciones/interno/correo-auth');
  });
});

describe('límite por IP del Gateway', () => {
  it('bloquea al superar el máximo y se reinicia con la ventana', () => {
    let instant = 1000000;
    const limit = createIpLimit({ windowMs: 60000, max: 2, now: () => instant });
    expect(limit.allow('10.0.0.1')).toBe(true);
    expect(limit.allow('10.0.0.1')).toBe(true);
    expect(limit.allow('10.0.0.1')).toBe(false);
    expect(limit.allow('10.0.0.2')).toBe(true);
    instant += 60001;
    expect(limit.allow('10.0.0.1')).toBe(true);
  });
});
