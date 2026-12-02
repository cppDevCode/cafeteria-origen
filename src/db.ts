import fs from 'fs';
import path from 'path';
import { Pool, type QueryResult, type QueryResultRow } from 'pg';
import { newDb } from 'pg-mem';
import config from './config';

function crearPool(): Pool {
  if (process.env.NODE_ENV === 'test' && process.env.USE_REAL_DB !== 'true') {
    const baseMemoria = newDb();
    const rutaEsquema = path.join(__dirname, '..', 'docker', 'initdb', '01-esquema.sql');
    if (fs.existsSync(rutaEsquema)) {
      baseMemoria.public.none(fs.readFileSync(rutaEsquema, 'utf8'));
    }
    baseMemoria.public.none(`
      CREATE TABLE IF NOT EXISTS pg_roles (
        rolname TEXT PRIMARY KEY,
        rolsuper BOOLEAN NOT NULL
      );
    `);
    if (config.db.user === 'postgres') {
      baseMemoria.public.none(
        "INSERT INTO pg_roles (rolname, rolsuper) VALUES ('pg_mem', TRUE) ON CONFLICT (rolname) DO NOTHING;"
      );
    } else {
      baseMemoria.public.none(
        "INSERT INTO pg_roles (rolname, rolsuper) VALUES ('pg_mem', FALSE) ON CONFLICT (rolname) DO NOTHING;"
      );
    }
    const adaptador = baseMemoria.adapters.createPg();
    const PoolMemoria = adaptador.Pool as unknown as typeof Pool;
    const poolMemoria = new PoolMemoria();
    const queryOriginal = poolMemoria.query.bind(poolMemoria);
    // Workaround documentado de pg-mem 3.x: las subconsultas escalares devuelven arreglo de 1 elemento.
    poolMemoria.query = (async (texto: string, valores?: unknown[]) => {
      const resultado = await queryOriginal(texto, valores);
      if (typeof texto === 'string' && texto.includes('pg_roles') && Array.isArray(resultado.rows)) {
        for (const fila of resultado.rows as Record<string, unknown>[]) {
          if (Array.isArray(fila.es_superusuario) && fila.es_superusuario.length === 1) {
            fila.es_superusuario = fila.es_superusuario[0];
          }
        }
      }
      return resultado;
    }) as typeof poolMemoria.query;
    return poolMemoria;
  }

  const poolReal = new Pool({
    host: config.db.host,
    port: config.db.port,
    database: config.db.database,
    user: config.db.user,
    password: config.db.password,
    max: 10,
    idleTimeoutMillis: 30000,
  });

  poolReal.on('error', (err) => {
    console.error('[db] error inesperado en el pool:', err.message);
  });

  return poolReal;
}

export const pool: Pool = crearPool();

/**
 * Ejecuta una consulta SQL parametrizada ($1, $2, ...) y devuelve el resultado tipado.
 */
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}
