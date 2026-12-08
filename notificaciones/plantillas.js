'use strict';

// Mensajes breves y deterministas. No incluyen datos de pago ni direcciones
// completas; el cliente consulta el detalle en la aplicación.
const MENSAJES = Object.freeze({
  pedido_confirmado: 'Recibimos tu pedido y quedó confirmado.',
  pedido_en_preparacion: 'Tu pedido está en preparación.',
  pedido_listo_retiro: 'Tu pedido está listo para retirar en la tienda.',
  pedido_en_reparto: 'Tu pedido salió a reparto.',
  pedido_entregado: 'Tu pedido fue entregado.',
  pedido_cancelado: 'Tu pedido fue cancelado.'
});

function plantilla(evento, pedidoId) {
  const mensaje = MENSAJES[evento];
  if (typeof mensaje !== 'string' || typeof pedidoId !== 'string') throw new Error('Evento inválido');
  return {
    asunto: `BasicMarket · ${pedidoId.slice(0, 8)}`,
    mensaje
  };
}

// Plantillas cerradas para los correos de Autenticación. El llamador solo elige
// un tipo permitido y el código: nunca el asunto ni el cuerpo.
const AUTH = Object.freeze({
  verificacion: Object.freeze({
    asunto: 'Verifica tu correo BasicMarket',
    cuerpo: (codigo) => `Tu código de verificación de BasicMarket es ${codigo}. Vence en 15 minutos y solo puede usarse una vez. Si no solicitaste esta verificación, ignora este mensaje.`
  }),
  recuperacion: Object.freeze({
    asunto: 'Recupera tu contraseña BasicMarket',
    cuerpo: (codigo) => `Tu código para restablecer la contraseña de BasicMarket es ${codigo}. Vence en 15 minutos y solo puede usarse una vez. Si no solicitaste el cambio, ignora este mensaje.`
  })
});

function plantillaAuth(tipo, codigo) {
  if (typeof tipo !== 'string' || !Object.hasOwn(AUTH, tipo) ||
      typeof codigo !== 'string' || !/^[0-9]{6}$/.test(codigo)) throw new Error('Plantilla inválida');
  return { asunto: AUTH[tipo].asunto, mensaje: AUTH[tipo].cuerpo(codigo) };
}

module.exports = { plantilla, MENSAJES, plantillaAuth };
