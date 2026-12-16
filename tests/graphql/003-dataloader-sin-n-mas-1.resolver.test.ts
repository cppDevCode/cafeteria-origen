import express, { type Request, type Response } from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import * as db from '../../src/db';
import { crearContexto, type ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import * as catalogoService from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio, UsuarioSesion } from '../../src/tipos';

const QUERY_LISTAR_PEDIDOS = `
  query ListarPedidosConRelaciones {
    pedidos {
      id
      estado
      total
      mesa {
        id
        numero
      }
      items {
        cantidad
        subtotal
        producto {
          id
          nombre
          precio
        }
      }
    }
  }
`;

const QUERY_CONSULTAR_PEDIDO = `
  query ConsultarPedidoPorId($id: ID!) {
    pedido(id: $id) {
      id
      estado
      total
      mesa {
        id
        numero
      }
      items {
        cantidad
        subtotal
        producto {
          id
          nombre
          precio
        }
      }
    }
  }
`;

interface ProductoGraphQL {
  readonly id: string;
  readonly nombre: string;
  readonly precio: number;
}

interface ItemPedidoGraphQL {
  readonly cantidad: number;
  readonly subtotal: number;
  readonly producto: ProductoGraphQL;
}

interface MesaGraphQL {
  readonly id: string;
  readonly numero: number;
}

interface PedidoGraphQL {
  readonly id: string;
  readonly estado: string;
  readonly total: number;
  readonly mesa: MesaGraphQL | null;
  readonly items: readonly ItemPedidoGraphQL[];
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esMesaGraphQL(valor: unknown): valor is MesaGraphQL {
  return esObjeto(valor) && typeof valor.id === 'string' && typeof valor.numero === 'number';
}

function esItemPedidoGraphQL(valor: unknown): valor is ItemPedidoGraphQL {
  return (
    esObjeto(valor) &&
    typeof valor.cantidad === 'number' &&
    typeof valor.subtotal === 'number' &&
    esObjeto(valor.producto) &&
    typeof valor.producto.id === 'string' &&
    typeof valor.producto.nombre === 'string' &&
    typeof valor.producto.precio === 'number'
  );
}

function parsearPedido(valor: unknown): PedidoGraphQL {
  if (
    !esObjeto(valor) ||
    typeof valor.id !== 'string' ||
    typeof valor.estado !== 'string' ||
    typeof valor.total !== 'number' ||
    (valor.mesa !== null && !esMesaGraphQL(valor.mesa)) ||
    !Array.isArray(valor.items) ||
    !valor.items.every(esItemPedidoGraphQL)
  ) {
    throw new Error('Formato de Pedido inválido en respuesta GraphQL.');
  }
  return {
    id: valor.id,
    estado: valor.estado,
    total: valor.total,
    mesa: valor.mesa,
    items: valor.items,
  };
}

function listaPedidosDe(data: unknown): PedidoGraphQL[] {
  if (!esObjeto(data) || !Array.isArray(data.pedidos)) {
    throw new Error('La respuesta no contiene la lista de pedidos.');
  }
  return data.pedidos.map(parsearPedido);
}

function pedidoDe(data: unknown): PedidoGraphQL {
  if (!esObjeto(data) || data.pedido == null) {
    throw new Error('La respuesta no contiene el pedido esperado.');
  }
  return parsearPedido(data.pedido);
}

function contextoBarista(): ContextoGraphQL {
  const barista: UsuarioSesion = {
    id: 3,
    username: 'barista',
    rol: 'barista',
    nombre: 'Barista',
  };
  return { usuario: barista, loaders: crearLoaders() };
}

function crearReqResSimulados(): { readonly req: Request; readonly res: Response } {
  const req: Request = Object.create(express.request);
  Object.defineProperty(req, 'headers', {
    value: {},
    configurable: true,
    enumerable: true,
  });
  const res: Response = Object.create(express.response);
  return { req, res };
}

async function obtenerMesasBase(): Promise<Mesa[]> {
  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas ORDER BY numero ASC'
  );
  return rows;
}

async function obtenerProductosBase(): Promise<ProductoConPrecio[]> {
  return catalogoService.listar({});
}

describe('003 — Nivel Resolvers: DataLoader sin consultas N+1 en Pedido e ItemPedido', () => {
  const servidor = crearServidorApollo();
  const pedidosCreados: number[] = [];
  const productosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
    await servidor.start();
  }, 30_000);

  afterAll(async () => {
    await servidor.stop();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados.splice(0)) {
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    for (const productoId of productosCreados.splice(0)) {
      await db.query('DELETE FROM productos WHERE id = $1', [productoId]);
    }
  });

  async function ejecutar(
    query: string,
    variables: Record<string, unknown>,
    contextValue: ContextoGraphQL
  ) {
    const respuesta = await servidor.executeOperation(
      { query, variables },
      { contextValue }
    );
    if (respuesta.body.kind !== 'single') {
      throw new Error('Se esperaba una respuesta GraphQL simple.');
    }
    return respuesta.body.singleResult;
  }

  it('CA-1: consultar 20 pedidos con mesa, items y producto ejecuta <= 4 consultas SQL usando = ANY($1)', async () => {
    await db.query('DELETE FROM pedidos');
    const mesas = await obtenerMesasBase();
    const productos = await obtenerProductosBase();
    const preciosPorId = new Map(productos.map((p) => [p.id, calcularPrecio(p)]));

    for (let i = 0; i < 20; i += 1) {
      const pA = productos[i % productos.length];
      const pB = productos[(i + 1) % productos.length];
      const mesaId = i < 18 ? mesas[i % 6].id : null;
      const creado = await crearPedido({
        mesaId,
        items: [
          { productoId: pA.id, cantidad: 1 },
          { productoId: pB.id, cantidad: 2 },
        ],
      });
      pedidosCreados.push(creado.id);
    }

    const espiaQuery = vi.spyOn(db, 'query');
    const resultado = await ejecutar(QUERY_LISTAR_PEDIDOS, {}, contextoBarista());

    expect(resultado.errors).toBeUndefined();
    const pedidos = listaPedidosDe(resultado.data);
    expect(pedidos).toHaveLength(20);

    for (const pedido of pedidos) {
      expect(pedido.items).toHaveLength(2);
      const sumaSubtotales = pedido.items.reduce((acc, item) => acc + item.subtotal, 0);
      expect(pedido.total).toBe(sumaSubtotales);
      for (const item of pedido.items) {
        const precioDominio = preciosPorId.get(Number(item.producto.id));
        expect(item.producto.precio).toBe(precioDominio);
        expect(item.subtotal).toBe((precioDominio ?? 0) * item.cantidad);
      }
    }

    expect(espiaQuery.mock.calls.length).toBeLessThanOrEqual(4);
    const consultasSql = espiaQuery.mock.calls.map(([sql]) => String(sql));
    expect(consultasSql.every((sql) => !sql.includes('${'))).toBe(true);

    const consultasBatch = consultasSql.filter((sql) => sql.includes('= ANY($1)'));
    expect(consultasBatch).toHaveLength(3);
  });

  it('CA-1: consultar pedidos para barra (mesa_id null) no consulta la tabla mesas y devuelve mesa null', async () => {
    await db.query('DELETE FROM pedidos');
    const [prod1, prod2] = await obtenerProductosBase();

    for (let i = 0; i < 5; i += 1) {
      const creado = await crearPedido({
        mesaId: null,
        items: [
          { productoId: prod1.id, cantidad: 1 },
          { productoId: prod2.id, cantidad: 1 },
        ],
      });
      pedidosCreados.push(creado.id);
    }

    const espiaQuery = vi.spyOn(db, 'query');
    const resultado = await ejecutar(QUERY_LISTAR_PEDIDOS, {}, contextoBarista());

    expect(resultado.errors).toBeUndefined();
    const pedidos = listaPedidosDe(resultado.data);
    expect(pedidos).toHaveLength(5);
    expect(pedidos.every((p) => p.mesa === null)).toBe(true);

    expect(espiaQuery.mock.calls.length).toBeLessThanOrEqual(3);
    const consultasMesas = espiaQuery.mock.calls.filter(([sql]) =>
      String(sql).includes('FROM mesas')
    );
    expect(consultasMesas).toHaveLength(0);
  });

  it('CA-4: múltiples pedidos compartiendo mesas y productos deduplican los IDs en una única carga batch por entidad', async () => {
    await db.query('DELETE FROM pedidos');
    const [mesaUnica] = await obtenerMesasBase();
    const [prodA, prodB] = await obtenerProductosBase();

    for (let i = 0; i < 10; i += 1) {
      const creado = await crearPedido({
        mesaId: mesaUnica.id,
        items: [
          { productoId: prodA.id, cantidad: 1 },
          { productoId: prodB.id, cantidad: 1 },
        ],
      });
      pedidosCreados.push(creado.id);
    }

    const espiaQuery = vi.spyOn(db, 'query');
    const resultado = await ejecutar(QUERY_LISTAR_PEDIDOS, {}, contextoBarista());

    expect(resultado.errors).toBeUndefined();
    expect(listaPedidosDe(resultado.data)).toHaveLength(10);
    expect(espiaQuery.mock.calls.length).toBeLessThanOrEqual(4);

    const llamadaMesas = espiaQuery.mock.calls.find(([sql]) =>
      String(sql).includes('FROM mesas')
    );
    expect(llamadaMesas?.[1]).toEqual([[mesaUnica.id]]);

    const llamadaProductos = espiaQuery.mock.calls.find(([sql]) =>
      String(sql).includes('FROM productos')
    );
    const idsProductosEnviados = llamadaProductos?.[1]?.[0];
    expect(Array.isArray(idsProductosEnviados)).toBe(true);
    expect(idsProductosEnviados).toHaveLength(2);
    expect(new Set(idsProductosEnviados as number[])).toEqual(new Set([prodA.id, prodB.id]));
  });

  it('CA-2: dos ejecuciones independientes con crearContexto distinto no comparten caché de DataLoader', async () => {
    const temporal = await catalogoService.crear({
      nombre: `Espresso Contexto A 003 ${Date.now()}`,
      tipo: 'espresso',
      variedad: 'Brasil',
      tamano: 'Pocillo',
      gramos: 18,
      precio_base: 2500,
      precio_por_gramo: 180,
      descripcion: 'Test aislamiento de contexto',
    });
    productosCreados.push(temporal.id);

    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: temporal.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    const sim1 = crearReqResSimulados();
    const sim2 = crearReqResSimulados();
    const ctx1 = crearContexto(sim1.req, sim1.res);
    const ctx2 = crearContexto(sim2.req, sim2.res);

    expect(ctx1.loaders).not.toBe(ctx2.loaders);
    expect(ctx1.loaders.productoPorId).not.toBe(ctx2.loaders.productoPorId);

    const res1 = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: String(pedido.id) }, ctx1);
    expect(res1.errors).toBeUndefined();
    expect(pedidoDe(res1.data).items[0]?.producto.nombre).toBe(temporal.nombre);

    const nombreActualizado = `Espresso Contexto B 003 ${Date.now()}`;
    await db.query('UPDATE productos SET nombre = $1 WHERE id = $2', [
      nombreActualizado,
      temporal.id,
    ]);

    const espiaQuery = vi.spyOn(db, 'query');
    const res2 = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: String(pedido.id) }, ctx2);

    expect(res2.errors).toBeUndefined();
    expect(espiaQuery).toHaveBeenCalled();
    expect(pedidoDe(res2.data).items[0]?.producto.nombre).toBe(nombreActualizado);
  });

  it('CA-5: ItemPedido.producto resuelve productos históricos desactivados y enmascara error si el producto falta físicamente', async () => {
    const temporal = await catalogoService.crear({
      nombre: `Espresso Historico 003 ${Date.now()}`,
      tipo: 'espresso',
      variedad: 'Etiopía',
      tamano: 'Mediano',
      gramos: 24,
      precio_base: 2500,
      precio_por_gramo: 180,
      descripcion: 'Producto histórico para desactivar',
    });
    productosCreados.push(temporal.id);

    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: temporal.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    await db.query('UPDATE productos SET activo = false WHERE id = $1', [temporal.id]);

    const resHistorico = await ejecutar(
      QUERY_CONSULTAR_PEDIDO,
      { id: String(pedido.id) },
      contextoBarista()
    );
    expect(resHistorico.errors).toBeUndefined();
    const productoResuelto = pedidoDe(resHistorico.data).items[0]?.producto;
    expect(productoResuelto?.id).toBe(String(temporal.id));
    expect(productoResuelto?.precio).toBe(calcularPrecio(temporal));

    vi.spyOn(catalogoService, 'obtenerProductosPorIds').mockResolvedValueOnce([]);
    const resFaltante = await ejecutar(
      QUERY_CONSULTAR_PEDIDO,
      { id: String(pedido.id) },
      contextoBarista()
    );

    expect(resFaltante.errors).toBeDefined();
    expect(resFaltante.errors?.[0]?.extensions?.code).toBe('INTERNAL_SERVER_ERROR');
    expect(resFaltante.errors?.[0]?.message).toBe('Ocurrió un error interno.');
    expect(JSON.stringify(resFaltante.errors)).not.toContain('stacktrace');
  });
});
