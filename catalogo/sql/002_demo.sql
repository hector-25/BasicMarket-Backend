-- Solo en una base nueva de demostración. No se ejecuta automáticamente.
-- Datos y precios ficticios. Inserción inicial sin auditoría ni movimientos.
USE basicmarket_catalogo_mvp;
START TRANSACTION;
INSERT INTO categorias (nombre,activa) VALUES ('Productos básicos',1);
INSERT INTO productos (codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo)
SELECT 'DEMO-001','Arroz de demostración',NULL,id, '1.25',NULL,2,1
FROM categorias WHERE nombre='Productos básicos';
INSERT INTO productos (codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo)
SELECT 'DEMO-002','Leche de demostración',NULL,id, '1.10',NULL,2,1
FROM categorias WHERE nombre='Productos básicos';
INSERT INTO productos (codigo,nombre,descripcion,categoria_id,precio,imagen_url,stock_minimo,activo)
SELECT 'DEMO-003','Aceite de demostración',NULL,id, '2.50',NULL,2,1
FROM categorias WHERE nombre='Productos básicos';
INSERT INTO inventario (producto_id,disponible,reservado)
SELECT id,0,0 FROM productos WHERE codigo IN ('DEMO-001','DEMO-002','DEMO-003');
COMMIT;
-- El stock comienza en cero: cargarlo desde la API con un actor y motivo reales.
