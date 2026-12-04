'use strict';

const express = require('express');
const { createAuthorization } = require('./authorization');
const { notFound, serverError } = require('../middleware/errors');
const { healthRoutes } = require('../routes/health');

const idValid = (value) => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max && value === value.trim();
const quantity = (v) => Number.isInteger(v) && v >= 0 && v <= 2147483647;
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
function productInput(b, creating) {
  const keys = ['nombre', 'descripcion', 'categoriaId', 'precio', 'imagenUrl', 'stockMinimo'];
  if (creating) keys.push('codigo');
  if (!exact(b, keys) || (creating && !text(b.codigo, 80)) || !text(b.nombre, 150) ||
      !(b.descripcion === null || (typeof b.descripcion === 'string' && b.descripcion.length <= 2000)) ||
      !idValid(b.categoriaId) || typeof b.precio !== 'string' || !/^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/.test(b.precio) ||
      !quantity(b.stockMinimo)) return false;
  if (b.imagenUrl !== null) {
    if (typeof b.imagenUrl !== 'string' || b.imagenUrl.length > 2048) return false;
    try { const url = new URL(b.imagenUrl); if (url.protocol !== 'https:' || url.username || url.password) return false; }
    catch (_) { return false; }
  }
  return true;
}

function createApp({ repository, authorize = createAuthorization(), diagnostic = () => {}, interno = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(healthRoutes('catalogo'));
  // Frontera interna (credencial de servicio, sin cookies) antes del parser
  // público; mantiene su propio límite y responde 503 si no está configurada.
  if (interno) app.use('/api/catalogo/interno', interno);
  app.use(express.json({ limit: '8kb', strict: true }));
  const staff = authorize(['administrador', 'cajero']);
  const admin = authorize(['administrador'], true);
  const adminRead = authorize(['administrador']);
  const invalid = (res) => res.status(400).json({ error: 'Datos inválidos' });
  const missing = (res) => res.status(404).json({ error: 'No encontrado' });
  const unavailable = (res) => res.status(503).json({ error: 'Servicio no disponible' });
  const run = (fn) => async (req, res) => {
    try { if (!repository) { diagnostic('REPOSITORIO', 'NO_INICIALIZADO'); return unavailable(res); } return await fn(req, res); }
    catch (e) {
      if (e.code === 'ER_DUP_ENTRY' || e.code === 'STOCK') return res.status(409).json({ error: 'Conflicto' });
      if (e.code === 'INVALID_CATEGORY' || e.code === 'ER_NO_REFERENCED_ROW_2') return invalid(res);
      diagnostic('MYSQL', e && e.code);
      return unavailable(res);
    }
  };
  const item = (res, value, status = 200) => value ? res.status(status).json({ item: value }) : missing(res);
  // Reservado sin contrato operativo de favoritos ni sesiones de cliente.
  app.use('/api/catalogo/favoritos', (req, res) => unavailable(res));
  app.get('/api/catalogo/productos', (req, res, next) => {
    const q = req.query;
    if (Object.keys(q).some((k) => !['q', 'categoria', 'bajo', 'incluir_inactivos'].includes(k)) ||
        (q.q !== undefined && (typeof q.q !== 'string' || q.q.length > 150)) ||
        (q.categoria !== undefined && !idValid(q.categoria)) ||
        (q.bajo !== undefined && q.bajo !== '1') || (q.incluir_inactivos !== undefined && q.incluir_inactivos !== '1')) return invalid(res);
    return q.bajo === '1' || q.incluir_inactivos === '1' ? staff(req, res, next) : next();
  }, run(async (req, res) => res.json({ items: await repository.products({ q: req.query.q, category: req.query.categoria,
    low: req.query.bajo === '1', inactive: req.query.incluir_inactivos === '1' }) })));
  app.get('/api/catalogo/productos/:id', run(async (req, res) => {
    if (!idValid(req.params.id)) return invalid(res);
    const value = await repository.product(req.params.id);
    if (!value) return missing(res);
    if (value.activo) return item(res, value);
    return staff(req, res, () => item(res, value));
  }));
  app.post('/api/catalogo/productos', admin, run(async (req, res) => {
    if (!productInput(req.body, true)) return invalid(res);
    const value = await repository.createProduct(req.body, req.catalogoActor);
    return value ? item(res, value, 201) : invalid(res);
  }));
  app.put('/api/catalogo/productos/:id', admin, run(async (req, res) => {
    if (!idValid(req.params.id) || !productInput(req.body, false)) return invalid(res);
    return item(res, await repository.updateProduct(req.params.id, req.body, req.catalogoActor));
  }));
  app.post('/api/catalogo/productos/:id/desactivar', admin, run(async (req, res) => {
    if (!idValid(req.params.id) || !exact(req.body, [])) return invalid(res);
    return item(res, await repository.deactivate(req.params.id, req.catalogoActor));
  }));
  app.get('/api/catalogo/categorias', run(async (req, res) => res.json({ items: await repository.categories() })));
  app.post('/api/catalogo/categorias', admin, run(async (req, res) => {
    if (!exact(req.body, ['nombre']) || !text(req.body.nombre, 100)) return invalid(res);
    return item(res, await repository.createCategory(req.body, req.catalogoActor), 201);
  }));
  app.put('/api/catalogo/categorias/:id', admin, run(async (req, res) => {
    if (!idValid(req.params.id) || !exact(req.body, ['nombre', 'activa']) || !text(req.body.nombre, 100) || typeof req.body.activa !== 'boolean') return invalid(res);
    return item(res, await repository.updateCategory(req.params.id, req.body, req.catalogoActor));
  }));
  app.get('/api/catalogo/inventario', staff, run(async (req, res) => res.json({ items: await repository.inventory() })));
  app.get('/api/catalogo/inventario/:productoId/movimientos', adminRead, run(async (req, res) => {
    if (!idValid(req.params.productoId)) return invalid(res);
    const value = await repository.movements(req.params.productoId);
    return value ? res.json({ items: value }) : missing(res);
  }));
  app.post('/api/catalogo/inventario/:productoId/movimientos', admin, run(async (req, res) => {
    const b = req.body;
    if (!idValid(req.params.productoId) || !exact(b, ['tipo', 'cantidad', 'motivo']) ||
        !['entrada', 'salida', 'ajuste'].includes(b.tipo) || !quantity(b.cantidad) || !text(b.motivo, 500)) return invalid(res);
    return item(res, await repository.move(req.params.productoId, b, req.catalogoActor), 201);
  }));
  app.use(notFound);
  app.use(serverError);
  return app;
}
module.exports = { createApp, productInput, idValid };
