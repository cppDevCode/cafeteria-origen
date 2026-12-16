import bcrypt from 'bcryptjs';
import { CATALOGO } from '../catalogo';
import * as db from '../db';
import { reiniciarRateLimitLogin } from '../graphql/rate-limit';
import { MESAS_INICIALES, USUARIOS_INICIALES } from '../inicializar';
import { sesiones } from '../middleware/sesion';

const SALT_ROUNDS = 12;

/**
 * Reinicia el estado del entorno de pruebas (`NODE_ENV=test`):
 * limpia sesiones activas, contadores de fuerza bruta y vacía todas las tablas
 * del dominio sin usar `TRUNCATE` ni `ALTER SEQUENCE` para compatibilidad con
 * `pg-mem` y el usuario PostgreSQL de mínimos privilegios `origen_app`.
 */
export async function resetearEntornoTest(): Promise<boolean> {
  sesiones.clear();
  reiniciarRateLimitLogin();

  if (db.restaurarBaseMemoria()) {
    return true;
  }

  await db.query('DELETE FROM pedido_items');
  await db.query('DELETE FROM pedidos');
  await db.query('DELETE FROM comentarios');
  await db.query('DELETE FROM mesas');
  await db.query('DELETE FROM productos');
  await db.query('DELETE FROM usuarios');

  return true;
}

/**
 * Siembra de manera idempotente y determinística los datos base para pruebas E2E
 * e integración (`5` usuarios, `18` productos activos y `10` mesas con `id = numero`),
 * dejando `pedidos` y `comentarios` limpios.
 */
export async function sembrarEntornoTest(): Promise<boolean> {
  await db.query('DELETE FROM pedido_items');
  await db.query('DELETE FROM pedidos');
  await db.query('DELETE FROM comentarios');

  for (const usuario of USUARIOS_INICIALES) {
    const passwordHash = await bcrypt.hash(usuario.password, SALT_ROUNDS);
    await db.query(
      `INSERT INTO usuarios (username, password, rol, nombre)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE
       SET password = EXCLUDED.password,
           rol = EXCLUDED.rol,
           nombre = EXCLUDED.nombre`,
      [usuario.username, passwordHash, usuario.rol, usuario.nombre]
    );
  }

  for (const producto of CATALOGO) {
    await db.query(
      `INSERT INTO productos
         (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion, activo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
       ON CONFLICT (nombre) DO UPDATE
       SET tipo = EXCLUDED.tipo,
           variedad = EXCLUDED.variedad,
           tamano = EXCLUDED.tamano,
           gramos = EXCLUDED.gramos,
           precio_base = EXCLUDED.precio_base,
           precio_por_gramo = EXCLUDED.precio_por_gramo,
           descripcion = EXCLUDED.descripcion,
           activo = TRUE`,
      [
        producto.nombre,
        producto.tipo,
        producto.variedad,
        producto.tamano,
        producto.gramos,
        producto.precio_base,
        producto.precio_por_gramo,
        producto.descripcion,
      ]
    );
  }

  for (const numero of MESAS_INICIALES) {
    await db.query(
      `INSERT INTO mesas (id, numero)
       VALUES ($1, $2)
       ON CONFLICT (numero) DO NOTHING`,
      [numero, numero]
    );
  }

  return true;
}
