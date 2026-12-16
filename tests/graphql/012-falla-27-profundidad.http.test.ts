import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { MENSAJE_LIMITE_PROFUNDIDAD } from '../../src/graphql/seguridad';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

const QUERY_CINCO_NIVELES = `
  query PedidoConVariedadHttp($id: ID!) {
    pedido(id: $id) {
      items {
        producto {
          variedad {
            nombre
          }
        }
      }
    }
  }
`;

const QUERY_CICLICA_SIETE_NIVELES = `
  query CiclicaSieteHttp($id: ID!) {
    pedido(id: $id) {
      mesa {
        pedidos {
          mesa {
            pedidos {
              mesa {
                id
              }
            }
          }
        }
      }
    }
  }
`;

const QUERY_FRAGMENTO_SIETE_NIVELES = `
  fragment CicloMesaHttp on Mesa {
    pedidos {
      mesa {
        id
      }
    }
  }
  query ProfundaFragmentoHttp($id: ID!) {
    pedido(id: $id) {
      mesa {
        pedidos {
          mesa {
            ...CicloMesaHttp
          }
        }
      }
    }
  }
`;

async function enviarPost(query: string, variables: Record<string, unknown>) {
  return request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json')
    .send({ query, variables });
}

async function buscarProducto(nombre: string): Promise<ProductoConPrecio> {
  const productos = await listar({});
  const encontrado = productos.find((p) => p.nombre === nombre);
  if (!encontrado) {
    throw new Error(`Producto de prueba no encontrado: ${nombre}`);
  }
  return encontrado;
}

async function buscarMesaPorNumero(numero: number): Promise<Mesa> {
  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas WHERE numero = $1',
    [numero]
  );
  if (!rows[0]) {
    throw new Error(`Mesa de prueba no encontrada: ${numero}`);
  }
  return rows[0];
}

describe('012 — Seguridad GraphQL HTTP: Falla #27 (límite de profundidad en POST /graphql)', () => {
  const entornoInicial = process.env.NODE_ENV;
  const pedidosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    process.env.NODE_ENV = entornoInicial;
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  it('CA-1: POST /graphql ejecuta consulta legitima de 5 niveles sobre pedido con variedad', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const mesa4 = await buscarMesaPorNumero(4);
    const creado = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: espresso.id, cantidad: 1 }],
    });
    pedidosCreados.push(creado.id);

    const res = await enviarPost(QUERY_CINCO_NIVELES, { id: String(creado.id) });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data).toEqual({
      pedido: {
        items: [
          {
            producto: {
              variedad: {
                nombre: 'Colombia',
              },
            },
          },
        ],
      },
    });
  });

  it('CA-2: POST /graphql rechaza consulta ciclica de 7 niveles con BAD_USER_INPUT sin tocar la base ni exponer codigoSeguridad', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await enviarPost(QUERY_CICLICA_SIETE_NIVELES, { id: '1' });

    expect(res.body.data).toBeUndefined();
    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(res.body.errors[0].message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(JSON.stringify(res.body)).not.toContain('codigoSeguridad');
    expect(JSON.stringify(res.body)).not.toContain('stacktrace');
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-3: POST /graphql rechaza consulta profunda oculta en fragmentos con BAD_USER_INPUT', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await enviarPost(QUERY_FRAGMENTO_SIETE_NIVELES, { id: '1' });

    expect(res.body.data).toBeUndefined();
    expect(res.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(res.body.errors[0].message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-6: POST /graphql en production rechaza consulta profunda con BAD_USER_INPUT sin revelar el esquema', async () => {
    process.env.NODE_ENV = 'production';
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await enviarPost(QUERY_CICLICA_SIETE_NIVELES, { id: '1' });

    expect(res.body.data).toBeUndefined();
    expect(res.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(res.body.errors[0].message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    const cuerpo = JSON.stringify(res.body);
    expect(cuerpo).not.toContain('codigoSeguridad');
    expect(cuerpo).not.toContain('stacktrace');
    expect(cuerpo).not.toContain('Did you mean');
    expect(cuerpo).not.toContain('pedidos');
    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
