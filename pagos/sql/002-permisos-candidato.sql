-- Candidato revisable; ejecutar manualmente solo tras autorización y creación
-- independiente de la cuenta. No crea usuarios ni configura contraseñas.
GRANT SELECT, INSERT ON basicmarket_pagos_mvp.intento_pago TO 'bm_pagos_app'@'127.0.0.1';
GRANT UPDATE (estado) ON basicmarket_pagos_mvp.intento_pago TO 'bm_pagos_app'@'127.0.0.1';
GRANT INSERT ON basicmarket_pagos_mvp.auditoria_pago TO 'bm_pagos_app'@'127.0.0.1';
