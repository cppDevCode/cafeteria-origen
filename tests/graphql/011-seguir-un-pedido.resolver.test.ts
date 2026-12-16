import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

const QUERY_CONSULTAR_PEDIDO = `
  query ConsultarPedido($id: ID!) {
    pedido(id: $id) {
      id
      estado
      total
      creadoEn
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

const QUERY_CONSULTAR_ESTADO_PEDIDO = `
  query ConsultarEstadoPedido($id: ID!) {
    pedido(id: $id) {
      id
      estado
      total
      creadoEn
    }
  }
`;

const MUTACION_CREAR_PEDIDO = `
  mutation CrearPedido($input: NuevoPedidoInput!) {
    crearPedido(input: $input) {
      id
      estado
      total
    }
  }
`;

const NOMBRE_PRODUCTO_TEMPORAL = 'Espresso Temporal Desactivable 011';
const REGEX_ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

interface ProductoItemGraphQL {
  readonly id: string;
  readonly nombre: string;
  readonly precio: number;
}

interface ItemPedidoGraphQL {
  readonly cantidad: number;
  readonly subtotal: number;
  readonly producto: ProductoItemGraphQL;
}

interface MesaGraphQL {
  readonly id: string;
  readonly numero: number;
}

interface PedidoGraphQL {
  readonly id: string;
  readonly estado: string;
  readonly total: number;
  readonly creadoEn: string;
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

function pedidoDe(data: unknown): PedidoGraphQL | null {
  if (!esObjeto(data)) {
    throw new Error('La respuesta no contiene data.');
  }
  if (data.pedido === null) {
    return null;
  }
  const p = data.pedido;
  if (
    !esObjeto(p) ||
    typeof p.id !== 'string' ||
    typeof p.estado !== 'string' ||
    typeof p.total !== 'number' ||
    typeof p.creadoEn !== 'string' ||
    (p.mesa !== null && !esMesaGraphQL(p.mesa)) ||
    !Array.isArray(p.items) ||
    !p.items.every(esItemPedidoGraphQL)
  ) {
    throw new Error('El formato de Pedido devuelto por GraphQL no es válido.');
  }
  return {
    id: p.id,
    estado: p.estado,
    total: p.total,
    creadoEn: p.creadoEn,
    mesa: p.mesa,
    items: p.items,
  };
}

function contextoAnonimo(): ContextoGraphQL {
  return { usuario: null, loaders: crearLoaders() };
}

async function ejecutar(query: string, variables: Record<string, unknown>) {
  const servidor = crearServidorApollo();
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

describe('011 — Nivel Resolvers: Query.pedido con executeOperation', () => {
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
    await db.query('DELETE FROM productos WHERE nombre = $1', [NOMBRE_PRODUCTO_TEMPORAL]);
  });

  it('CA-1: cliente no autenticado ejecuta ConsultarPedido y recibe id, estado, total, creadoEn ISO 8601, mesa e items con subtotal y producto', async () => {
    const etiopia = await buscarProducto('Espresso Taza grande Etiopía');
    const mesa7 = await buscarMesaPorNumero(7);

    const creado = await crearPedido({
      mesaId: mesa7.id,
      items: [{ productoId: etiopia.id, cantidad: 1 }],
    });
    pedidosCreados.push(creado.id);

    const resultado = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: String(creado.id) });

    expect(resultado.errors).toBeUndefined();
    const pedido = pedidoDe(resultado.data);
    expect(pedido).not.toBeNull();
    expect(pedido?.id).toBe(String(creado.id));
    expect(pedido?.estado).toBe('PENDIENTE');
    expect(pedido?.total).toBe(11140);
    expect(pedido?.creadoEn).toMatch(REGEX_ISO_8601);
    expect(pedido?.mesa).toEqual({ id: String(mesa7.id), numero: 7 });
    expect(pedido?.items).toEqual([
      {
        cantidad: 1,
        subtotal: 11140,
        producto: {
          id: String(etiopia.id),
          nombre: 'Espresso Taza grande Etiopía',
          precio: 11140,
        },
      },
    ]);
  });

  it('CA-2: ConsultarPedido sobre pedido de barra devuelve mesa null con items y total correctos', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');

    const creado = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 2 }],
    });
    pedidosCreados.push(creado.id);

    const resultado = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: String(creado.id) });

    expect(resultado.errors).toBeUndefined();
    const pedido = pedidoDe(resultado.data);
    expect(pedido).not.toBeNull();
    expect(pedido?.mesa).toBeNull();
    expect(pedido?.estado).toBe('PENDIENTE');
    expect(pedido?.total).toBe(5000);
    expect(pedido?.creadoEn).toMatch(REGEX_ISO_8601);
    expect(pedido?.items).toEqual([
      {
        cantidad: 2,
        subtotal: 5000,
        producto: {
          id: String(muffin.id),
          nombre: 'Muffin de chocolate',
          precio: 2500,
        },
      },
    ]);
  });

  it('CA-3: ConsultarPedido con id inexistente devuelve null sin errores', async () => {
    const porMaxInt = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: '2147483647' });
    const porInexistente = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: '999999' });

    expect(porMaxInt.errors).toBeUndefined();
    expect(pedidoDe(porMaxInt.data)).toBeNull();
    expect(porInexistente.errors).toBeUndefined();
    expect(pedidoDe(porInexistente.data)).toBeNull();
  });

  it('CA-4: ConsultarPedido con id invalido o fuera de INT4 falla con BAD_USER_INPUT sin reflejar la entrada ni tocar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');
    const invalidos = [
      '',
      'abc',
      '0',
      '-1',
      '1.5',
      '2147483648',
      '9999999999',
      '1; DROP TABLE pedidos',
      '<script>alert(1)</script>',
    ];

    for (const id of invalidos) {
      const resultado = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id });
      expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resultado.errors?.[0]?.message).toBe('El identificador del pedido no es válido.');
      if (id.length > 0) {
        expect(resultado.errors?.[0]?.message).not.toContain(id);
      }
    }

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-5: ConsultarPedido resuelve producto desactivado posteriormente, subtotal historico y todos los estados del ciclo', async () => {
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO productos
         (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion, activo)
       VALUES ($1, 'espresso', 'Colombia', 'Mediano', 27, 2500, 180, 'Temporal 011', true)
       RETURNING id`,
      [NOMBRE_PRODUCTO_TEMPORAL]
    );
    const productoTempId = rows[0].id;

    const creado = await crearPedido({
      mesaId: null,
      items: [{ productoId: productoTempId, cantidad: 2 }],
    });
    pedidosCreados.push(creado.id);

    // Desactivamos el producto después de crear el pedido: el histórico debe seguir resolviéndose.
    await db.query('UPDATE productos SET activo = false WHERE id = $1', [productoTempId]);

    const transiciones: ReadonlyArray<readonly [string, string]> = [
      ['en_preparacion', 'EN_PREPARACION'],
      ['listo', 'LISTO'],
      ['entregado', 'ENTREGADO'],
      ['cancelado', 'CANCELADO'],
      ['abierto', 'PENDIENTE'],
      ['preparando', 'EN_PREPARACION'],
    ];

    for (const [estadoDb, estadoEsperado] of transiciones) {
      await db.query('UPDATE pedidos SET estado = $1 WHERE id = $2', [estadoDb, creado.id]);

      const resultado = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: String(creado.id) });
      expect(resultado.errors).toBeUndefined();
      const pedido = pedidoDe(resultado.data);
      expect(pedido?.estado).toBe(estadoEsperado);
      expect(pedido?.items).toEqual([
        {
          cantidad: 2,
          subtotal: 14720,
          producto: {
            id: String(productoTempId),
            nombre: NOMBRE_PRODUCTO_TEMPORAL,
            precio: 7360,
          },
        },
      ]);
    }
  });

  it('CA-6: escenarios migrados de tests/pedidos.test.ts coinciden exactamente con calcularPrecio() por cantidad', async () => {
    const espressoPocilloCol = await buscarProducto('Espresso Pocillo Colombia'); // $5740
    const muffin = await buscarProducto('Muffin de chocolate'); // $2500
    const filtradoGrandeBra = await buscarProducto('Filtrado Taza grande Brasil'); // $6700
    const espressoGrandeEti = await buscarProducto('Espresso Taza grande Etiopía'); // $11140

    const mesa1 = await buscarMesaPorNumero(1);
    const mesa3 = await buscarMesaPorNumero(3);
    const mesa7 = await buscarMesaPorNumero(7);

    // Escenario 1 (tests/pedidos.test.ts): 2 x 5740 + 1 x 2500 = 13980 en mesa 3
    const res1 = await ejecutar(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: mesa3.id,
        items: [
          { productoId: String(espressoPocilloCol.id), cantidad: 2 },
          { productoId: String(muffin.id), cantidad: 1 },
        ],
      },
    });
    expect(res1.errors).toBeUndefined();
    const id1 = esObjeto(res1.data) && esObjeto(res1.data.crearPedido)
      ? String(res1.data.crearPedido.id)
      : '';
    pedidosCreados.push(Number(id1));

    const consulta1 = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: id1 });
    expect(consulta1.errors).toBeUndefined();
    const p1 = pedidoDe(consulta1.data);
    expect(p1?.mesa?.numero).toBe(3);
    expect(p1?.total).toBe(2 * calcularPrecio(espressoPocilloCol) + calcularPrecio(muffin));
    expect(p1?.total).toBe(13980);
    expect(p1?.items.map((i) => i.subtotal)).toEqual([11480, 2500]);

    // Escenario 2 (tests/pedidos.test.ts): 3 x 6700 = 20100 en mesa 1
    const res2 = await ejecutar(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: mesa1.id,
        items: [{ productoId: String(filtradoGrandeBra.id), cantidad: 3 }],
      },
    });
    expect(res2.errors).toBeUndefined();
    const id2 = esObjeto(res2.data) && esObjeto(res2.data.crearPedido)
      ? String(res2.data.crearPedido.id)
      : '';
    pedidosCreados.push(Number(id2));

    const consulta2 = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: id2 });
    expect(consulta2.errors).toBeUndefined();
    const p2 = pedidoDe(consulta2.data);
    expect(p2?.mesa?.numero).toBe(1);
    expect(p2?.total).toBe(3 * calcularPrecio(filtradoGrandeBra));
    expect(p2?.total).toBe(20100);
    expect(p2?.items[0]?.subtotal).toBe(20100);

    // Escenario 3 (tests/pedidos.test.ts): GET /:id -> 1 x 11140 en mesa 7
    const res3 = await ejecutar(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: mesa7.id,
        items: [{ productoId: String(espressoGrandeEti.id), cantidad: 1 }],
      },
    });
    expect(res3.errors).toBeUndefined();
    const id3 = esObjeto(res3.data) && esObjeto(res3.data.crearPedido)
      ? String(res3.data.crearPedido.id)
      : '';
    pedidosCreados.push(Number(id3));

    const consulta3 = await ejecutar(QUERY_CONSULTAR_PEDIDO, { id: id3 });
    expect(consulta3.errors).toBeUndefined();
    const p3 = pedidoDe(consulta3.data);
    expect(p3?.mesa?.numero).toBe(7);
    expect(p3?.total).toBe(calcularPrecio(espressoGrandeEti));
    expect(p3?.total).toBe(11140);
    expect(p3?.items).toHaveLength(1);
    expect(p3?.items[0]?.producto.nombre).toBe('Espresso Taza grande Etiopía');
  });

  it('CA-7: ConsultarPedido sin seleccionar mesa ni items no consulta las tablas mesas ni pedido_items', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const creado = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(creado.id);

    const espiaQuery = vi.spyOn(db, 'query');
    const resultado = await ejecutar(QUERY_CONSULTAR_ESTADO_PEDIDO, { id: String(creado.id) });

    expect(resultado.errors).toBeUndefined();
    expect(esObjeto(resultado.data) && esObjeto(resultado.data.pedido)).toBe(true);
    expect(espiaQuery).toHaveBeenCalledTimes(1);
    const sqls = espiaQuery.mock.calls.map(([sql]) => sql.toLowerCase());
    expect(sqls.some((sql) => sql.includes('from mesas'))).toBe(false);
    expect(sqls.some((sql) => sql.includes('from pedido_items'))).toBe(false);
    expect(sqls.some((sql) => sql.includes('from productos'))).toBe(false);
  });
});
