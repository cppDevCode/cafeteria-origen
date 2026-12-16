import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import {
  MENSAJE_LIMITE_COSTO,
  MENSAJE_LIMITE_LISTADO,
  MENSAJE_VARIABLES_INVALIDAS,
} from '../../src/graphql/seguridad';
import { inicializarBase } from '../../src/inicializar';

const AUTOR_RESENA_HTTP = '__test_013_http__';

const QUERY_COSTOSA_HTTP = `
  query ListadosAnidadosHttp {
    pedidos {
      mesa {
        pedidos {
          items {
            producto {
              nombre
            }
          }
        }
      }
    }
  }
`;

const QUERY_PRODUCTOS_LIMIT = `
  query ListarProductosHttp($limit: Int) {
    productos(limit: $limit) {
      id
      nombre
      precio
    }
  }
`;

const QUERY_RESENAS_LIMIT = `
  query ListarResenasHttp($limit: Int) {
    resenas(limit: $limit) {
      id
      autor
      texto
      puntaje
    }
  }
`;

async function enviarPost(query: string, variables: Record<string, unknown> = {}) {
  return request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json')
    .send({ query, variables });
}

describe('013 — Seguridad GraphQL HTTP: Falla #28 (límite de costo y paginación en POST /graphql)', () => {
  const entornoInicial = process.env.NODE_ENV;

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    process.env.NODE_ENV = entornoInicial;
    vi.restoreAllMocks();
    await db.query('DELETE FROM comentarios WHERE autor = $1', [AUTOR_RESENA_HTTP]);
  });

  it('CA-1: POST /graphql rechaza consulta costosa con TOO_MANY_REQUESTS sin tocar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await enviarPost(QUERY_COSTOSA_HTTP);

    expect(res.body.data).toBeUndefined();
    expect(res.body.errors[0].extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
    expect(res.body.errors[0].message).toBe(MENSAJE_LIMITE_COSTO);
    expect(JSON.stringify(res.body)).not.toContain('codigoSeguridad');
    expect(JSON.stringify(res.body)).not.toContain('stacktrace');
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-4: POST /graphql rechaza limit 500 y limit decimal con BAD_USER_INPUT sin reflejar la entrada', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resExcedido = await enviarPost(QUERY_PRODUCTOS_LIMIT, { limit: 500 });
    expect(resExcedido.status).toBe(200);
    expect(resExcedido.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resExcedido.body.errors[0].message).toBe(MENSAJE_LIMITE_LISTADO);
    expect(JSON.stringify(resExcedido.body.errors)).not.toContain('500');

    const resDecimal = await enviarPost(QUERY_PRODUCTOS_LIMIT, { limit: 1.5 });
    expect([200, 400]).toContain(resDecimal.status);
    expect(resDecimal.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resDecimal.body.errors[0].message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(JSON.stringify(resDecimal.body.errors)).not.toContain('1.5');

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-5: POST /graphql respeta limit valido en productos y resenas con HTTP 200', async () => {
    const resProductos = await enviarPost(QUERY_PRODUCTOS_LIMIT, { limit: 4 });
    expect(resProductos.status).toBe(200);
    expect(resProductos.body.errors).toBeUndefined();
    expect(resProductos.body.data.productos).toHaveLength(4);

    for (let i = 1; i <= 3; i += 1) {
      await db.query(
        'INSERT INTO comentarios (autor, texto, calificacion) VALUES ($1, $2, $3)',
        [AUTOR_RESENA_HTTP, `Resena HTTP 013 #${i}`, 4]
      );
    }

    const resResenas = await enviarPost(QUERY_RESENAS_LIMIT, { limit: 2 });
    expect(resResenas.status).toBe(200);
    expect(resResenas.body.errors).toBeUndefined();
    expect(resResenas.body.data.resenas).toHaveLength(2);
  });

  it('CA-6: POST /graphql en production rechaza consulta costosa con TOO_MANY_REQUESTS sin revelar el esquema', async () => {
    process.env.NODE_ENV = 'production';
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await enviarPost(QUERY_COSTOSA_HTTP);

    expect(res.body.data).toBeUndefined();
    expect(res.body.errors[0].extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
    expect(res.body.errors[0].message).toBe(MENSAJE_LIMITE_COSTO);
    const cuerpo = JSON.stringify(res.body);
    expect(cuerpo).not.toContain('codigoSeguridad');
    expect(cuerpo).not.toContain('stacktrace');
    expect(cuerpo).not.toContain('Did you mean');
    expect(cuerpo).not.toContain('pedidos');
    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
