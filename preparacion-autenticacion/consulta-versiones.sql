-- Solo tras verificar que versiones_esquema existe y con identidad auditora.
-- No incluir en inspección inicial: en bootstrap la tabla aún no existe.
SELECT version, estado, checksum_sha256, iniciada_en, finalizada_en
FROM versiones_esquema ORDER BY version;
