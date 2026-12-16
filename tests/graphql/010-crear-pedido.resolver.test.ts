import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { MENSAJE_VARIABLES_INVALIDAS } from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

const MUTACION_CREAR_PEDIDO = `
  mutation CrearPedido($input: NuevoPedidoInput!) {
    crearPedido(input: $input) {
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
          tipo
          precio
          variedad {
            nombre
            descripcion
          }
        }
      }
    }
  }
`;

const NOMBRE_INACTIVO = 'Espresso Mediano Colombia Inactivo 010 Resolver';
const REGEX_ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

interface VariedadGraphQL {
  readonly nombre: string;
  readonly descripcion: string;
}

interface ProductoItemGraphQL {
  readonly id: string;
  readonly nombre: string;
  readonly tipo: string;
  readonly precio: number;
  readonly variedad: VariedadGraphQL | null;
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

function esVariedadGraphQL(valor: unknown): valor is VariedadGraphQL {
  return (
    esObjeto(valor) &&
    typeof valor.nombre === 'string' &&
    typeof valor.descripcion === 'string'
  );
}

function esItemPedidoGraphQL(valor: unknown): valor is ItemPedidoGraphQL {
  return (
    esObjeto(valor) &&
    typeof valor.cantidad === 'number' &&
    typeof valor.subtotal === 'number' &&
    esObjeto(valor.producto) &&
    typeof valor.producto.id === 'string' &&
    typeof valor.producto.nombre === 'string' &&
    typeof valor.producto.tipo === 'string' &&
    typeof valor.producto.precio === 'number' &&
    (valor.producto.variedad === null || esVariedadGraphQL(valor.producto.variedad))
  );
}

function pedidoDe(data: unknown): PedidoGraphQL {
  if (!esObjeto(data) || !esObjeto(data.crearPedido)) {
    throw new Error('La respuesta no contiene data.crearPedido.');
  }
  const p = data.crearPedido;
  if (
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

async function ejecutar(variables: Record<string, unknown>) {
  const servidor = crearServidorApollo();
  const respuesta = await servidor.executeOperation(
    { query: MUTACION_CREAR_PEDIDO, variables },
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

async function contarPedidosEItems(): Promise<{ pedidos: number; items: number }> {
  const { rows: rowsPedidos } = await db.query<{ id: number }>('SELECT id FROM pedidos');
  const { rows: rowsItems } = await db.query<{ id: number }>('SELECT id FROM pedido_items');
  return { pedidos: rowsPedidos.length, items: rowsItems.length };
}

describe('010 — Nivel Resolvers: Mutation.crearPedido con executeOperation', () => {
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
    await db.query('DELETE FROM productos WHERE nombre = $1', [NOMBRE_INACTIVO]);
  });

  it('CA-1: crearPedido con mesaId 4, 2 expresos medianos Colombia y 1 muffin crea pedido PENDIENTE con total 17220', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const resultado = await ejecutar({
      input: {
        mesaId: mesa4.id,
        items: [
          { productoId: String(espresso.id), cantidad: 2 },
          { productoId: String(muffin.id), cantidad: 1 },
        ],
      },
    });

    expect(resultado.errors).toBeUndefined();
    const pedido = pedidoDe(resultado.data);
    pedidosCreados.push(Number(pedido.id));

    expect(pedido.estado).toBe('PENDIENTE');
    expect(pedido.total).toBe(17220);
    expect(pedido.creadoEn).toMatch(REGEX_ISO_8601);
    expect(pedido.mesa).toEqual({ id: String(mesa4.id), numero: 4 });
    expect(pedido.items).toHaveLength(2);
    expect(pedido.items[0]).toEqual({
      cantidad: 2,
      subtotal: 14720,
      producto: {
        id: String(espresso.id),
        nombre: 'Espresso Mediano Colombia',
        tipo: 'EXPRESO',
        precio: 7360,
        variedad: {
          nombre: 'Colombia',
          descripcion: 'Acidez media, cuerpo equilibrado, notas cítricas y florales.',
        },
      },
    });
    expect(pedido.items[1]).toEqual({
      cantidad: 1,
      subtotal: 2500,
      producto: {
        id: String(muffin.id),
        nombre: 'Muffin de chocolate',
        tipo: 'PASTELERIA',
        precio: 2500,
        variedad: null,
      },
    });
  });

  it('CA-2: crearPedido sin mesaId crea pedido PENDIENTE para retirar en barra con mesa null', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');

    const omitido = await ejecutar({
      input: { items: [{ productoId: String(muffin.id), cantidad: 1 }] },
    });
    expect(omitido.errors).toBeUndefined();
    const pedidoOmitido = pedidoDe(omitido.data);
    pedidosCreados.push(Number(pedidoOmitido.id));
    expect(pedidoOmitido.estado).toBe('PENDIENTE');
    expect(pedidoOmitido.mesa).toBeNull();
    expect(pedidoOmitido.total).toBe(2500);

    const explicitoNull = await ejecutar({
      input: { mesaId: null, items: [{ productoId: String(muffin.id), cantidad: 2 }] },
    });
    expect(explicitoNull.errors).toBeUndefined();
    const pedidoNull = pedidoDe(explicitoNull.data);
    pedidosCreados.push(Number(pedidoNull.id));
    expect(pedidoNull.estado).toBe('PENDIENTE');
    expect(pedidoNull.mesa).toBeNull();
    expect(pedidoNull.total).toBe(5000);
  });

  it('CA-3: crearPedido rechaza items vacios y mas de 20 items con BAD_USER_INPUT en castellano', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const espiaQuery = vi.spyOn(db, 'query');
    const mensajeEsperado = 'El pedido debe incluir entre 1 y 20 ítems.';

    const vacia = await ejecutar({ input: { mesaId: 4, items: [] } });
    expect(vacia.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(vacia.errors?.[0]?.message).toBe(mensajeEsperado);

    const excedida = await ejecutar({
      input: {
        mesaId: 4,
        items: Array.from({ length: 21 }, () => ({
          productoId: String(muffin.id),
          cantidad: 1,
        })),
      },
    });
    expect(excedida.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(excedida.errors?.[0]?.message).toBe(mensajeEsperado);
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-4: crearPedido rechaza cantidad 0, negativa y 21 con BAD_USER_INPUT en castellano', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const espiaQuery = vi.spyOn(db, 'query');
    const mensajeEsperado = 'La cantidad de cada ítem debe ser un entero entre 1 y 20.';

    for (const cantidad of [0, -2, 21]) {
      const resultado = await ejecutar({
        input: { mesaId: 4, items: [{ productoId: String(muffin.id), cantidad }] },
      });
      expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resultado.errors?.[0]?.message).toBe(mensajeEsperado);
    }

    const decimal = await ejecutar({
      input: { mesaId: 4, items: [{ productoId: String(muffin.id), cantidad: 1.5 }] },
    });
    expect(decimal.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(decimal.errors?.[0]?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(decimal.errors?.[0]?.message).not.toContain('1.5');

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-5: crearPedido rechaza mesaId y productoId invalidos sin reflejar la entrada ni tocar la base', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const espiaQuery = vi.spyOn(db, 'query');

    for (const mesaId of [0, -1]) {
      const resultado = await ejecutar({
        input: { mesaId, items: [{ productoId: String(muffin.id), cantidad: 1 }] },
      });
      expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resultado.errors?.[0]?.message).toBe(
        'El identificador de la mesa debe ser un entero positivo.'
      );
      expect(resultado.errors?.[0]?.message).not.toContain(String(mesaId));
    }

    const mesaOverflow = await ejecutar({
      input: { mesaId: 2147483648, items: [{ productoId: String(muffin.id), cantidad: 1 }] },
    });
    expect(mesaOverflow.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(mesaOverflow.errors?.[0]?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(mesaOverflow.errors?.[0]?.message).not.toContain('2147483648');

    const idsInvalidos = [
      '',
      'abc',
      '0',
      '-3',
      '1.5',
      '2147483648',
      '1; DROP TABLE pedidos',
      '<script>alert(1)</script>',
    ];
    for (const productoId of idsInvalidos) {
      const resultado = await ejecutar({
        input: { mesaId: 4, items: [{ productoId, cantidad: 1 }] },
      });
      expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resultado.errors?.[0]?.message).toBe(
        'El identificador del producto no es válido.'
      );
      if (productoId.length > 0) {
        expect(resultado.errors?.[0]?.message).not.toContain(productoId);
      }
    }

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-6: crearPedido rechaza mesaId inexistente con BAD_USER_INPUT sin crear registros', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const antes = await contarPedidosEItems();

    const resultado = await ejecutar({
      input: { mesaId: 999, items: [{ productoId: String(muffin.id), cantidad: 1 }] },
    });

    expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resultado.errors?.[0]?.message).toBe('La mesa indicada no existe.');
    expect(await contarPedidosEItems()).toEqual(antes);
  });

  it('CA-7: crearPedido rechaza productoId inexistente o producto inactivo con BAD_USER_INPUT sin escrituras parciales', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO productos
         (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion, activo)
       VALUES ($1, 'espresso', 'Colombia', 'Mediano', 27, 2500, 180, 'Producto inactivo 010', false)
       RETURNING id`,
      [NOMBRE_INACTIVO]
    );
    const idInactivo = rows[0].id;
    const antes = await contarPedidosEItems();

    const inexistente = await ejecutar({
      input: {
        mesaId: null,
        items: [
          { productoId: String(muffin.id), cantidad: 1 },
          { productoId: '999999', cantidad: 1 },
        ],
      },
    });
    expect(inexistente.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(inexistente.errors?.[0]?.message).toBe(
      'Uno de los productos indicados no existe o no está disponible.'
    );

    const inactivo = await ejecutar({
      input: {
        mesaId: null,
        items: [
          { productoId: String(muffin.id), cantidad: 1 },
          { productoId: String(idInactivo), cantidad: 1 },
        ],
      },
    });
    expect(inactivo.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(inactivo.errors?.[0]?.message).toBe(
      'Uno de los productos indicados no existe o no está disponible.'
    );

    expect(await contarPedidosEItems()).toEqual(antes);
  });
});
