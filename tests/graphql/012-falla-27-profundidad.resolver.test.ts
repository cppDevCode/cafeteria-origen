import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { MENSAJE_LIMITE_PROFUNDIDAD } from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

const QUERY_CINCO_NIVELES = `
  query PedidoConVariedad($id: ID!) {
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

const QUERY_SEIS_NIVELES = `
  query ProfundidadExactaSeis($id: ID!) {
    pedido(id: $id) {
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

const QUERY_CICLICA_SIETE_NIVELES = `
  query CiclicaSiete($id: ID!) {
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
  fragment CicloMesa on Mesa {
    pedidos {
      mesa {
        id
      }
    }
  }
  query ProfundaPorFragmento($id: ID!) {
    pedido(id: $id) {
      ... on Pedido {
        mesa {
          pedidos {
            mesa {
              ...CicloMesa
            }
          }
        }
      }
    }
  }
`;

const MUTACION_SIETE_NIVELES = `
  mutation CrearPedidoProfundo($input: NuevoPedidoInput!) {
    crearPedido(input: $input) {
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

function contextoAnonimo(): ContextoGraphQL {
  return { usuario: null, loaders: crearLoaders() };
}

async function ejecutar(
  query: string,
  variables: Record<string, unknown>,
  entorno?: string
) {
  const servidor = crearServidorApollo(undefined, entorno ? { entorno } : undefined);
  const respuesta = await servidor.executeOperation(
    { query, variables },
    { contextValue: contextoAnonimo() }
  );
  if (respuesta.body.kind !== 'single') {
    throw new Error('Se esperaba una respuesta simple.');
  }
  return respuesta.body.singleResult;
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

describe('012 — Nivel Resolvers: Falla #27 (limiteDeProfundidad en executeOperation)', () => {
  const pedidosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  it('CA-1: executeOperation permite consulta legitima de 5 niveles y en el limite exacto de 6 niveles', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const mesa4 = await buscarMesaPorNumero(4);
    const creado = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: espresso.id, cantidad: 1 }],
    });
    pedidosCreados.push(creado.id);

    const resCinco = await ejecutar(QUERY_CINCO_NIVELES, { id: String(creado.id) });
    expect(resCinco.errors).toBeUndefined();
    expect(resCinco.data).toEqual({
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

    const resSeis = await ejecutar(QUERY_SEIS_NIVELES, { id: '999999' });
    expect(resSeis.errors).toBeUndefined();
    expect(resSeis.data).toEqual({ pedido: null });
  });

  it('CA-2: executeOperation rechaza consulta ciclica de 7 niveles con BAD_USER_INPUT sin tocar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(QUERY_CICLICA_SIETE_NIVELES, { id: '1' });

    expect(resultado.data).toBeUndefined();
    expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resultado.errors?.[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(JSON.stringify(resultado)).not.toContain('codigoSeguridad');
    expect(JSON.stringify(resultado)).not.toContain('stacktrace');
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-3: executeOperation rechaza profundidad mayor a 6 oculta en fragmentos nombrados e inline sin tocar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(QUERY_FRAGMENTO_SIETE_NIVELES, { id: '1' });

    expect(resultado.data).toBeUndefined();
    expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resultado.errors?.[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-5: executeOperation rechaza mutacion crearPedido con seleccion de 7 niveles sin insertar en la base', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(MUTACION_SIETE_NIVELES, {
      input: {
        mesaId: null,
        items: [{ productoId: String(muffin.id), cantidad: 1 }],
      },
    });

    expect(resultado.data).toBeUndefined();
    expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resultado.errors?.[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-6: executeOperation en production preserva BAD_USER_INPUT y mensaje en castellano sin filtrar metadatos', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(QUERY_CICLICA_SIETE_NIVELES, { id: '1' }, 'production');

    expect(resultado.data).toBeUndefined();
    expect(resultado.errors?.[0]?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(resultado.errors?.[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    const texto = JSON.stringify(resultado);
    expect(texto).not.toContain('codigoSeguridad');
    expect(texto).not.toContain('stacktrace');
    expect(texto).not.toContain('mesa');
    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
