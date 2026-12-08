'use strict';

const { createNotificador, claveIdempotente } = require('../notificaciones/notificador');

const pedidoId = '11111111-1111-4111-8111-111111111111';
const clienteId = '7';

function memoryStore() {
  const rows = new Map();
  return {
    rows,
    async registrar(input) {
      if (rows.has(input.clave)) return { nueva: false, estado: rows.get(input.clave).estado };
      rows.set(input.clave, { ...input, estado: 'pendiente' });
      return { nueva: true, estado: 'pendiente' };
    },
    async marcar(clave, estado) {
      const row = rows.get(clave); if (!row) throw new Error('no existe'); row.estado = estado; return true;
    }
  };
}

function adapters() {
  return {
    email: { enviar: jest.fn(async () => ({ simulado: true })) },
    whatsapp: { enviar: jest.fn(async () => ({ simulado: true })) }
  };
}

describe('notificador', () => {
  test('registra un canal por evento y evita duplicados', async () => {
    const store = memoryStore(); const envios = adapters();
    const notificador = createNotificador({ store, adapters: envios });
    const first = await notificador.notificar({ evento: 'pedido_confirmado', pedidoId, clienteId });
    expect(first.notificaciones).toEqual([
      { canal: 'email', estado: 'simulada', repetido: false },
      { canal: 'whatsapp', estado: 'simulada', repetido: false }
    ]);
    expect(envios.email.enviar).toHaveBeenCalledTimes(1);
    const second = await notificador.notificar({ evento: 'pedido_confirmado', pedidoId, clienteId });
    expect(second.notificaciones.every((item) => item.repetido)).toBe(true);
    expect(envios.email.enviar).toHaveBeenCalledTimes(1);
    expect(store.rows.size).toBe(2);
  });

  test('usa una clave distinta por destinatario y canal', () => {
    const a = claveIdempotente({ pedidoId, evento: 'pedido_confirmado', clienteId, canal: 'email' });
    const b = claveIdempotente({ pedidoId, evento: 'pedido_confirmado', clienteId, canal: 'whatsapp' });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  test('un fallo de envío queda marcado y no lanza', async () => {
    const store = memoryStore();
    const envios = { email: { enviar: jest.fn(async () => { throw new Error('sin red'); }) },
      whatsapp: { enviar: jest.fn(async () => ({ simulado: true })) } };
    const notificador = createNotificador({ store, adapters: envios });
    const result = await notificador.notificar({ evento: 'pedido_entregado', pedidoId, clienteId });
    expect(result.notificaciones).toEqual([
      { canal: 'email', estado: 'fallida', repetido: false },
      { canal: 'whatsapp', estado: 'simulada', repetido: false }
    ]);
    expect([...store.rows.values()].find((row) => row.canal === 'email').estado).toBe('fallida');
  });

  test('rechaza eventos fuera del catálogo y pedidos inválidos', async () => {
    const notificador = createNotificador({ store: memoryStore(), adapters: adapters() });
    await expect(notificador.notificar({ evento: 'otro', pedidoId, clienteId })).rejects.toMatchObject({ code: 'INVALIDO' });
    await expect(notificador.notificar({ evento: 'pedido_confirmado', pedidoId: 'x', clienteId })).rejects.toMatchObject({ code: 'INVALIDO' });
  });

  test('no se compone sin adaptadores', () => {
    expect(() => createNotificador({ store: memoryStore(), adapters: {} })).toThrow('Sin adaptadores');
  });
});
