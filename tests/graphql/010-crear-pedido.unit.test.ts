import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import {
  esquemaNuevoPedido,
  estadoDominioAGraphQL,
} from '../../src/graphql/resolvers/pedido.resolvers';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import {
  crearPedido,
  obtenerItemsPorPedido,
  obtenerMesaPorId,
} from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';
import { ErrorValidacion } from '../../src/validacion';

const NOMBRE_INACTIVO = 'Espresso Mediano Colombia Inactivo 010 Unit';

interface ErrorRechazo {
  readonly mensaje: string;
  readonly codigo: unknown;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function errorDeRechazo(accion: () => unknown): ErrorRechazo {
  try {
    accion();
  } catch (err: unknown) {
    const mensaje = err instanceof Error ? err.message : '';
    const codigo =
      esObjeto(err) && esObjeto(err.extensions) ? err.extensions.code : undefined;
    return { mensaje, codigo };
  }
  throw new Error('Se esperaba que la validacion rechazara la entrada.');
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

async function insertarProductoInactivo(): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion, activo)
     VALUES ($1, 'espresso', 'Colombia', 'Mediano', 27, 2500, 180, 'Producto inactivo de prueba 010', false)
     RETURNING id`,
    [NOMBRE_INACTIVO]
  );
  return rows[0].id;
}

describe('010 — Nivel Unitario: mesas iniciales, esquemas zod, traductor de estado y pedidos.service', () => {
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

  it('CA-9: inicializarBase carga las mesas 1 a 10 de forma idempotente sin duplicados', async () => {
    await inicializarBase();

    const { rows } = await db.query<Mesa>('SELECT id, numero FROM mesas ORDER BY numero ASC');

    expect(rows.map((m) => m.numero)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  }, 30_000);

  it('CA-3: esquemaNuevoPedido rechaza lista de items vacia o mayor a 20 con BAD_USER_INPUT', () => {
    const mensajeEsperado = 'El pedido debe incluir entre 1 y 20 ítems.';

    const vacia = errorDeRechazo(() =>
      validarConZod(esquemaNuevoPedido, { mesaId: 1, items: [] })
    );
    expect(vacia.codigo).toBe('BAD_USER_INPUT');
    expect(vacia.mensaje).toBe(mensajeEsperado);

    const excedida = errorDeRechazo(() =>
      validarConZod(esquemaNuevoPedido, {
        mesaId: 1,
        items: Array.from({ length: 21 }, () => ({ productoId: '1', cantidad: 1 })),
      })
    );
    expect(excedida.codigo).toBe('BAD_USER_INPUT');
    expect(excedida.mensaje).toBe(mensajeEsperado);

    const alLimite = validarConZod(esquemaNuevoPedido, {
      mesaId: null,
      items: Array.from({ length: 20 }, () => ({ productoId: '1', cantidad: 1 })),
    });
    expect(alLimite.items).toHaveLength(20);
  });

  it('CA-4: esquemaNuevoPedido rechaza cantidad 0, negativa, 21 o decimal con BAD_USER_INPUT', () => {
    const mensajeEsperado = 'La cantidad de cada ítem debe ser un entero entre 1 y 20.';

    for (const cantidad of [0, -2, 21, 1.5]) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaNuevoPedido, {
          mesaId: 1,
          items: [{ productoId: '1', cantidad }],
        })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(mensajeEsperado);
      if (cantidad !== 0) {
        expect(error.mensaje).not.toContain(String(cantidad));
      }
    }

    expect(
      validarConZod(esquemaNuevoPedido, {
        mesaId: 1,
        items: [
          { productoId: '1', cantidad: 1 },
          { productoId: '2', cantidad: 20 },
        ],
      }).items
    ).toHaveLength(2);
  });

  it('CA-5: esquemaNuevoPedido rechaza mesaId y productoId invalidos o fuera de INT4 sin reflejar la entrada', () => {
    const mensajeMesa = 'El identificador de la mesa debe ser un entero positivo.';
    const mensajeProducto = 'El identificador del producto no es válido.';
    const mensajeInput = 'Los datos del pedido no son válidos.';

    for (const mesaId of [0, -1, 1.5, 2147483648, 9999999999]) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaNuevoPedido, {
          mesaId,
          items: [{ productoId: '1', cantidad: 1 }],
        })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(mensajeMesa);
      expect(error.mensaje).not.toContain(String(mesaId));
    }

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
      const error = errorDeRechazo(() =>
        validarConZod(esquemaNuevoPedido, {
          mesaId: 1,
          items: [{ productoId, cantidad: 1 }],
        })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(mensajeProducto);
      if (productoId.length > 0) {
        expect(error.mensaje).not.toContain(productoId);
      }
    }

    const extraRaiz = errorDeRechazo(() =>
      validarConZod(esquemaNuevoPedido, {
        mesaId: 1,
        items: [{ productoId: '1', cantidad: 1 }],
        total: 1,
      })
    );
    expect(extraRaiz.codigo).toBe('BAD_USER_INPUT');
    expect(extraRaiz.mensaje).toBe(mensajeInput);

    const extraItem = errorDeRechazo(() =>
      validarConZod(esquemaNuevoPedido, {
        mesaId: 1,
        items: [{ productoId: '1', cantidad: 1, precio: 1 }],
      })
    );
    expect(extraItem.codigo).toBe('BAD_USER_INPUT');
    expect(extraItem.mensaje).toBe(mensajeInput);

    const valido = validarConZod(esquemaNuevoPedido, {
      mesaId: 2147483647,
      items: [{ productoId: '2147483647', cantidad: 1 }],
    });
    expect(valido.mesaId).toBe(2147483647);
  });

  it('CA-1: estadoDominioAGraphQL traduce estados canonicos y heredados de REST al enum GraphQL', () => {
    expect(estadoDominioAGraphQL('pendiente')).toBe('PENDIENTE');
    expect(estadoDominioAGraphQL('abierto')).toBe('PENDIENTE');
    expect(estadoDominioAGraphQL('PENDIENTE')).toBe('PENDIENTE');
    expect(estadoDominioAGraphQL('en_preparacion')).toBe('EN_PREPARACION');
    expect(estadoDominioAGraphQL('preparando')).toBe('EN_PREPARACION');
    expect(estadoDominioAGraphQL('EN_PREPARACION')).toBe('EN_PREPARACION');
    expect(estadoDominioAGraphQL('listo')).toBe('LISTO');
    expect(estadoDominioAGraphQL('LISTO')).toBe('LISTO');
    expect(estadoDominioAGraphQL('entregado')).toBe('ENTREGADO');
    expect(estadoDominioAGraphQL('ENTREGADO')).toBe('ENTREGADO');
    expect(estadoDominioAGraphQL('cancelado')).toBe('CANCELADO');
    expect(estadoDominioAGraphQL('CANCELADO')).toBe('CANCELADO');

    expect(() => estadoDominioAGraphQL('estado_invalido_xyz')).toThrow(Error);
  });

  it('CA-1: crearPedido persiste el pedido en estado pendiente con mesa_id y total calculado por calcularPrecio()', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const pedido = await crearPedido({
      mesaId: mesa4.id,
      items: [
        { productoId: espresso.id, cantidad: 2 },
        { productoId: muffin.id, cantidad: 1 },
      ],
    });
    pedidosCreados.push(pedido.id);

    const totalEsperado = 2 * calcularPrecio(espresso) + 1 * calcularPrecio(muffin);
    expect(totalEsperado).toBe(17220);
    expect(pedido.estado).toBe('pendiente');
    expect(pedido.mesa_id).toBe(mesa4.id);
    expect(pedido.mesa).toBe('4');
    expect(Number(pedido.total)).toBe(totalEsperado);

    const mesaGuardada = await obtenerMesaPorId(mesa4.id);
    expect(mesaGuardada).toEqual({ id: mesa4.id, numero: 4 });

    const items = await obtenerItemsPorPedido(pedido.id);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      producto_id: espresso.id,
      cantidad: 2,
    });
    expect(Number(items[0].precio_unitario)).toBe(7360);
    expect(items[1]).toMatchObject({
      producto_id: muffin.id,
      cantidad: 1,
    });
    expect(Number(items[1].precio_unitario)).toBe(2500);
  });

  it('CA-2: crearPedido sin mesaId guarda mesa_id en null para retirar en barra', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');

    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 2 }],
    });
    pedidosCreados.push(pedido.id);

    expect(pedido.estado).toBe('pendiente');
    expect(pedido.mesa_id).toBeNull();
    expect(pedido.mesa).toBeNull();
    expect(Number(pedido.total)).toBe(2 * calcularPrecio(muffin));
  });

  it('CA-6: crearPedido rechaza mesaId inexistente sin insertar filas en pedidos ni pedido_items', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const antes = await contarPedidosEItems();

    await expect(
      crearPedido({
        mesaId: 999,
        items: [{ productoId: muffin.id, cantidad: 1 }],
      })
    ).rejects.toThrow(new ErrorValidacion('La mesa indicada no existe.'));

    await expect(
      crearPedido({
        mesaId: 2147483648,
        items: [{ productoId: muffin.id, cantidad: 1 }],
      })
    ).rejects.toThrow(ErrorValidacion);

    const despues = await contarPedidosEItems();
    expect(despues).toEqual(antes);
  });

  it('CA-7: crearPedido rechaza productoId inexistente o producto inactivo sin dejar escrituras parciales', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const idInactivo = await insertarProductoInactivo();
    const antes = await contarPedidosEItems();

    await expect(
      crearPedido({
        mesaId: null,
        items: [
          { productoId: muffin.id, cantidad: 1 },
          { productoId: 999999, cantidad: 1 },
        ],
      })
    ).rejects.toThrow(
      new ErrorValidacion('Uno de los productos indicados no existe o no está disponible.')
    );

    await expect(
      crearPedido({
        mesaId: null,
        items: [
          { productoId: muffin.id, cantidad: 1 },
          { productoId: idInactivo, cantidad: 1 },
        ],
      })
    ).rejects.toThrow(
      new ErrorValidacion('Uno de los productos indicados no existe o no está disponible.')
    );

    await expect(
      crearPedido({
        mesaId: null,
        items: [{ productoId: 2147483648, cantidad: 1 }],
      })
    ).rejects.toThrow(ErrorValidacion);

    const despues = await contarPedidosEItems();
    expect(despues).toEqual(antes);
  });

  it('CA-9: crearPedido y obtenerMesaPorId ejecutan consultas SQL 100% parametrizadas', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const espiaQuery = vi.spyOn(db, 'query');

    const pedido = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    await obtenerMesaPorId(mesa4.id);
    await obtenerItemsPorPedido(pedido.id);

    expect(espiaQuery).toHaveBeenCalled();
    for (const [sql, params] of espiaQuery.mock.calls) {
      expect(sql).toContain('$1');
      expect(sql).not.toContain('${');
      expect(Array.isArray(params)).toBe(true);
      expect((params ?? []).length).toBeGreaterThan(0);
    }
  });
});
