'use strict';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[0-9]{6}$/;
const TIPOS = Object.freeze(['verificacion', 'recuperacion']);

// Transporte SMTP real con Nodemailer. Solo se compone con configuración
// completa y STARTTLS obligatorio en el puerto 587: no acepta TLS implícito ni
// otros puertos. Las credenciales viven únicamente en el entorno y nunca se
// registran. El código no se escribe en logs.
function createSmtpMailer({ env = {}, nodemailer = null, plantillaAuth = null } = {}) {
  if (!env || typeof env !== 'object' || !nodemailer || typeof nodemailer.createTransport !== 'function' ||
      typeof plantillaAuth !== 'function') throw new Error('Correo no disponible');

  const host = typeof env.SMTP_HOST === 'string' ? env.SMTP_HOST.trim() : '';
  const port = typeof env.SMTP_PORT === 'string' ? env.SMTP_PORT.trim() : '';
  const secure = typeof env.SMTP_SECURE === 'string' ? env.SMTP_SECURE.trim().toLowerCase() : '';
  const user = typeof env.SMTP_USER === 'string' ? env.SMTP_USER.trim() : '';
  const pass = typeof env.SMTP_PASS === 'string' ? env.SMTP_PASS : '';
  const from = typeof env.MAIL_FROM === 'string' ? env.MAIL_FROM.trim() : '';

  if (host !== 'smtp.gmail.com' || port !== '587' || secure !== 'false' ||
      !EMAIL.test(user) || pass.trim().length < 8 || !EMAIL.test(from)) {
    throw new Error('Correo no disponible');
  }

  const transport = nodemailer.createTransport({
    host,
    port: 587,
    secure: false,
    requireTLS: true,
    auth: { user, pass },
    tls: { minVersion: 'TLSv1.2' },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });

  return Object.freeze({
    available: true,
    async enviar({ correo, tipo, codigo } = {}) {
      if (typeof correo !== 'string' || !EMAIL.test(correo) ||
          !TIPOS.includes(tipo) || typeof codigo !== 'string' || !CODE.test(codigo)) {
        throw new Error('Correo no disponible');
      }
      const { asunto, mensaje } = plantillaAuth(tipo, codigo);
      await transport.sendMail({ from, to: correo, subject: asunto, text: mensaje });
      return { enviado: true };
    }
  });
}

module.exports = { createSmtpMailer };
