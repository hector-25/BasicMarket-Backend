-- BASICMARKET MVP - RF-01
-- PASO 0: crear la base aislada.
-- Ejecutar SOLO con una cuenta administrativa revisada y SOLO si la base no existe.
-- No ejecutar sobre bases existentes ni reutilizar nombres de produccion.
-- MySQL 8.4.13, puerto 3307. La validacion real queda a cargo del operador.

CREATE DATABASE `basicmarket_autenticacion_mvp`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_bin;

-- Verificacion manual (no crea nada):
-- SHOW CREATE DATABASE `basicmarket_autenticacion_mvp`;
