import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import * as db from '../../src/db';
import {
  agruparPorClave,
  alinearPorId,
  crearLoaders,
} from '../../src/graphql/loaders';
import { inicializarBase } from '../../src/inicializar';
import {
  crear as crearProducto,
  eliminar as desactivarProducto,
  listar as listarProductos,
  obtenerProductosPorIds,
} from '../../src/services/catalogo.service';
import {
  crearPedido,
  obtenerItemsPorPedidoIds,
  obtenerMesasPorIds,
  obtenerPedidosPorMesaIds,
} from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

async function obtenerMesasBase(): Promise<Mesa[]> {
  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas ORDER BY numero ASC'
  );
  if (rows.length < 3) {
    throw new Error('Se requieren al menos 3 mesas iniciales para las pruebas.');
  }
  return rows;
}

async function obtenerProductosBase(): Promise<ProductoConPrecio[]> {
  const productos = await listarProductos({});
  if (productos.length < 2) {
    throw new Error('Se requieren al menos 2 productos iniciales para las pruebas.');
  }
  return productos;
}

describe('003 — Nivel Unitario: Funciones batch parametrizadas y fábrica de DataLoaders', () => {
  const pedidosCreados: number[] = [];
  const productosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados.splice(0)) {
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    for (const productoId of productosCreados.splice(0)) {
      await db.query('DELETE FROM productos WHERE id = $1', [productoId]);
    }
  });

  it('CA-3: obtenerProductosPorIds consulta con = ANY($1), calcula precios con calcularPrecio() e incluye productos desactivados', async () => {
    const [productoBase] = await obtenerProductosBase();
    const nombreTemporal = `Espresso Desactivado 003 ${Date.now()}`;
    const temporal = await crearProducto({
      nombre: nombreTemporal,
      tipo: 'espresso',
      variedad: 'Colombia',
      tamano: 'Mediano',
      gramos: 27,
      precio_base: 2500,
      precio_por_gramo: 180,
      descripcion: 'Producto temporal para historial',
    });
    productosCreados.push(temporal.id);
    await desactivarProducto(temporal.id);

    const espiaQuery = vi.spyOn(db, 'query');
    const resultado = await obtenerProductosPorIds([
      productoBase.id,
      temporal.id,
      productoBase.id,
      999_999,
    ]);

    expect(espiaQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = espiaQuery.mock.calls[0] ?? [];
    expect(sql).toContain('= ANY($1)');
    expect(sql).not.toContain('${');
    expect(params).toEqual([[productoBase.id, temporal.id, 999_999]]);

    expect(resultado).toHaveLength(2);
    const encontradoBase = resultado.find((p) => p.id === productoBase.id);
    const encontradoInactivo = resultado.find((p) => p.id === temporal.id);
    expect(encontradoBase?.precio).toBe(calcularPrecio(productoBase));
    expect(encontradoInactivo?.activo).toBe(false);
    expect(encontradoInactivo?.precio).toBe(calcularPrecio(temporal));
  });

  it('CA-3: obtenerMesasPorIds, obtenerItemsPorPedidoIds y obtenerPedidosPorMesaIds consultan por lotes con = ANY($1) sin duplicados ni SQL interpolado', async () => {
    const [mesa1, mesa2] = await obtenerMesasBase();
    const [prod1, prod2] = await obtenerProductosBase();

    const ped1 = await crearPedido({
      mesaId: mesa1.id,
      items: [
        { productoId: prod1.id, cantidad: 1 },
        { productoId: prod2.id, cantidad: 2 },
      ],
    });
    const ped2 = await crearPedido({
      mesaId: mesa1.id,
      items: [{ productoId: prod1.id, cantidad: 3 }],
    });
    const ped3 = await crearPedido({
      mesaId: mesa2.id,
      items: [{ productoId: prod2.id, cantidad: 1 }],
    });
    pedidosCreados.push(ped1.id, ped2.id, ped3.id);

    const espiaQuery = vi.spyOn(db, 'query');

    const mesas = await obtenerMesasPorIds([mesa1.id, mesa2.id, mesa1.id]);
    const items = await obtenerItemsPorPedidoIds([ped1.id, ped2.id, ped1.id]);
    const pedidos = await obtenerPedidosPorMesaIds([mesa1.id, mesa2.id, mesa1.id]);

    expect(espiaQuery).toHaveBeenCalledTimes(3);

    const [sqlMesas, paramsMesas] = espiaQuery.mock.calls[0] ?? [];
    expect(sqlMesas).toContain('= ANY($1)');
    expect(sqlMesas).not.toContain('${');
    expect(paramsMesas).toEqual([[mesa1.id, mesa2.id]]);
    expect(mesas.map((m) => m.id).sort((a, b) => a - b)).toEqual([mesa1.id, mesa2.id]);

    const [sqlItems, paramsItems] = espiaQuery.mock.calls[1] ?? [];
    expect(sqlItems).toContain('= ANY($1)');
    expect(sqlItems).not.toContain('${');
    expect(paramsItems).toEqual([[ped1.id, ped2.id]]);
    expect(items).toHaveLength(3);
    expect(items.every((item) => typeof item.producto_nombre === 'string')).toBe(true);

    const [sqlPedidos, paramsPedidos] = espiaQuery.mock.calls[2] ?? [];
    expect(sqlPedidos).toContain('= ANY($1)');
    expect(sqlPedidos).not.toContain('${');
    expect(paramsPedidos).toEqual([[mesa1.id, mesa2.id]]);
    expect(pedidos.map((p) => p.id)).toEqual([ped1.id, ped2.id, ped3.id]);
  });

  it('CA-3: las funciones batch devuelven [] sin ejecutar consultas SQL cuando reciben una lista vacía', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const [productos, mesas, items, pedidos] = await Promise.all([
      obtenerProductosPorIds([]),
      obtenerMesasPorIds([]),
      obtenerItemsPorPedidoIds([]),
      obtenerPedidosPorMesaIds([]),
    ]);

    expect(productos).toEqual([]);
    expect(mesas).toEqual([]);
    expect(items).toEqual([]);
    expect(pedidos).toEqual([]);
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-3: alinearPorId y agruparPorClave preservan orden, longitud y valores por defecto ante claves repetidas o inexistentes', () => {
    interface EntidadSimple {
      readonly id: number;
      readonly etiqueta: string;
    }
    const filasEntidades: readonly EntidadSimple[] = [
      { id: 1, etiqueta: 'uno' },
      { id: 3, etiqueta: 'tres' },
    ];
    expect(alinearPorId([3, 1, 99, 1], filasEntidades)).toEqual([
      { id: 3, etiqueta: 'tres' },
      { id: 1, etiqueta: 'uno' },
      null,
      { id: 1, etiqueta: 'uno' },
    ]);

    interface HijoSimple {
      readonly clave: number | null;
      readonly valor: string;
    }
    const filasHijos: readonly HijoSimple[] = [
      { clave: 10, valor: 'a' },
      { clave: null, valor: 'ignorar' },
      { clave: 20, valor: 'b' },
      { clave: 10, valor: 'c' },
    ];
    expect(agruparPorClave([20, 10, 30, 20], filasHijos, (f) => f.clave)).toEqual([
      [{ clave: 20, valor: 'b' }],
      [
        { clave: 10, valor: 'a' },
        { clave: 10, valor: 'c' },
      ],
      [],
      [{ clave: 20, valor: 'b' }],
    ]);
  });

  it('CA-4: crearLoaders agrupa y deduplica claves dentro de un mismo tick ejecutando una sola consulta batch por entidad', async () => {
    const [mesa1, mesa2, mesaSinPedidos] = await obtenerMesasBase();
    const [prod1, prod2] = await obtenerProductosBase();

    const ped1 = await crearPedido({
      mesaId: mesa1.id,
      items: [{ productoId: prod1.id, cantidad: 1 }],
    });
    const ped2 = await crearPedido({
      mesaId: mesa2.id,
      items: [{ productoId: prod2.id, cantidad: 2 }],
    });
    pedidosCreados.push(ped1.id, ped2.id);

    const loaders = crearLoaders();
    const espiaQuery = vi.spyOn(db, 'query');

    const [
      resProd1,
      resProd2,
      resProd1Rep,
      resProdInexistente,
      resMesa1,
      resMesa1Rep,
      resMesaInexistente,
      resItems1,
      resItems2,
      resItemsInexistente,
      resPedidosMesa1,
      resPedidosMesaVacia,
    ] = await Promise.all([
      loaders.productoPorId.load(prod1.id),
      loaders.productoPorId.load(prod2.id),
      loaders.productoPorId.load(prod1.id),
      loaders.productoPorId.load(999_999),
      loaders.mesaPorId.load(mesa1.id),
      loaders.mesaPorId.load(mesa1.id),
      loaders.mesaPorId.load(999_999),
      loaders.itemsPorPedidoId.load(ped1.id),
      loaders.itemsPorPedidoId.load(ped2.id),
      loaders.itemsPorPedidoId.load(999_999),
      loaders.pedidosPorMesaId.load(mesa1.id),
      loaders.pedidosPorMesaId.load(mesaSinPedidos.id),
    ]);

    expect(espiaQuery).toHaveBeenCalledTimes(4);
    for (const [sql] of espiaQuery.mock.calls) {
      expect(sql).toContain('= ANY($1)');
    }

    expect(resProd1?.id).toBe(prod1.id);
    expect(resProd2?.id).toBe(prod2.id);
    expect(resProd1Rep?.id).toBe(prod1.id);
    expect(resProdInexistente).toBeNull();

    expect(resMesa1?.id).toBe(mesa1.id);
    expect(resMesa1Rep?.id).toBe(mesa1.id);
    expect(resMesaInexistente).toBeNull();

    expect(resItems1).toHaveLength(1);
    expect(resItems1[0]?.producto_id).toBe(prod1.id);
    expect(resItems2).toHaveLength(1);
    expect(resItems2[0]?.producto_id).toBe(prod2.id);
    expect(resItemsInexistente).toEqual([]);

    expect(resPedidosMesa1.some((p) => p.id === ped1.id)).toBe(true);
    expect(resPedidosMesaVacia).toEqual([]);
  });

  it('CA-2: llamadas sucesivas a crearLoaders crean instancias independientes que no comparten caché', async () => {
    const [prod1] = await obtenerProductosBase();
    const loadersA = crearLoaders();
    const loadersB = crearLoaders();

    expect(loadersA).not.toBe(loadersB);
    expect(loadersA.productoPorId).not.toBe(loadersB.productoPorId);
    expect(loadersA.mesaPorId).not.toBe(loadersB.mesaPorId);
    expect(loadersA.itemsPorPedidoId).not.toBe(loadersB.itemsPorPedidoId);
    expect(loadersA.pedidosPorMesaId).not.toBe(loadersB.pedidosPorMesaId);

    const espiaQuery = vi.spyOn(db, 'query');

    await loadersA.productoPorId.load(prod1.id);
    expect(espiaQuery).toHaveBeenCalledTimes(1);

    // Segunda lectura en el mismo loader usa su caché local.
    await loadersA.productoPorId.load(prod1.id);
    expect(espiaQuery).toHaveBeenCalledTimes(1);

    // Un loader fresco de otra petición vuelve a consultar la base de datos.
    await loadersB.productoPorId.load(prod1.id);
    expect(espiaQuery).toHaveBeenCalledTimes(2);
  });
});
