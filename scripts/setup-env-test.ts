/**
 * Inicializa variables de entorno de prueba únicamente cuando las suites se
 * ejecutan fuera de Docker sin variables exportadas en la terminal.
 * Dentro del contenedor (donde `DB_USER` ya está definido por Docker Compose),
 * conserva intacta la conexión contra PostgreSQL real.
 */
if (!process.env.DB_USER) {
  process.env.NODE_ENV = 'test';
  process.env.DB_HOST = process.env.DB_HOST || 'localhost';
  process.env.DB_PORT = process.env.DB_PORT || '5432';
  process.env.DB_NAME = process.env.DB_NAME || 'origen_test';
  process.env.DB_USER = 'origen_app';
  process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'Test_Db_Origen_2026!';
  process.env.SESSION_SECRET =
    process.env.SESSION_SECRET || 'Test_Session_Secret_Origen_2026!';
  process.env.ADMIN_PASSWORD =
    process.env.ADMIN_PASSWORD || 'Test_Admin_Origen_2026!';
}
