-- Solo lectura de metadatos del esquema aislado; no modifica objetos ni datos.
-- Los conteos no son aserciones: comparar los resultados con 01-esquema.sql.

-- Tablas base: el borrador contiene diez.
SELECT COUNT(*) AS total_tablas
FROM information_schema.tables
WHERE table_schema = 'basicmarket_autenticacion_test'
  AND table_type = 'BASE TABLE';

SELECT table_name, engine, table_collation
FROM information_schema.tables
WHERE table_schema = 'basicmarket_autenticacion_test'
  AND table_type = 'BASE TABLE'
ORDER BY table_name;

-- Conteo de restricciones, no de columnas: una FK compuesta cuenta una vez.
SELECT constraint_type, COUNT(*) AS total_restricciones
FROM information_schema.table_constraints
WHERE constraint_schema = 'basicmarket_autenticacion_test'
  AND table_schema = 'basicmarket_autenticacion_test'
  AND constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY', 'CHECK')
GROUP BY constraint_type
ORDER BY constraint_type;

-- Una fila por columna de PK, en orden.
SELECT table_name, constraint_name, column_name, ordinal_position
FROM information_schema.key_column_usage
WHERE constraint_schema = 'basicmarket_autenticacion_test'
  AND table_schema = 'basicmarket_autenticacion_test'
  AND constraint_name = 'PRIMARY'
ORDER BY table_name, ordinal_position;

-- Una fila por columna de FK. Se incluyen el orden y la columna referenciada,
-- además de las acciones referenciales; así se inspeccionan FK compuestas.
SELECT k.table_name, k.constraint_name, k.ordinal_position, k.column_name,
       k.referenced_table_schema, k.referenced_table_name,
       k.referenced_column_name, k.position_in_unique_constraint,
       r.update_rule, r.delete_rule
FROM information_schema.key_column_usage AS k
JOIN information_schema.referential_constraints AS r
  ON r.constraint_schema = k.constraint_schema
 AND r.constraint_name = k.constraint_name
 AND r.table_name = k.table_name
WHERE k.constraint_schema = 'basicmarket_autenticacion_test'
  AND k.table_schema = 'basicmarket_autenticacion_test'
  AND k.referenced_table_name IS NOT NULL
ORDER BY k.table_name, k.constraint_name, k.ordinal_position;

-- Restricciones CHECK y expresión declarada; ENFORCED indica su estado.
SELECT t.table_name, t.constraint_name, t.enforced, c.check_clause
FROM information_schema.table_constraints AS t
JOIN information_schema.check_constraints AS c
  ON c.constraint_schema = t.constraint_schema
 AND c.constraint_name = t.constraint_name
WHERE t.constraint_schema = 'basicmarket_autenticacion_test'
  AND t.table_schema = 'basicmarket_autenticacion_test'
  AND t.constraint_type = 'CHECK'
ORDER BY t.table_name, t.constraint_name;

-- Conteo de índices distintos por tabla y total, no de columnas de índice.
SELECT COUNT(*) AS total_indices
FROM (
  SELECT table_name, index_name
  FROM information_schema.statistics
  WHERE table_schema = 'basicmarket_autenticacion_test'
  GROUP BY table_name, index_name
) AS indices_distintos;

SELECT table_name, COUNT(DISTINCT index_name) AS total_indices
FROM information_schema.statistics
WHERE table_schema = 'basicmarket_autenticacion_test'
GROUP BY table_name
ORDER BY table_name;

-- Una fila por componente de índice; NON_UNIQUE=0 indica unicidad.
SELECT table_name, index_name, non_unique, seq_in_index, column_name,
       expression, sub_part, index_type, is_visible
FROM information_schema.statistics
WHERE table_schema = 'basicmarket_autenticacion_test'
ORDER BY table_name, index_name, seq_in_index;
