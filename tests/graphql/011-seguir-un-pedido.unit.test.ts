import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import {
  creadoEnDePedido,
  esquemaIdPedido,
  subtotalDeItem,
  totalDePedido,
} from '../../src/graphql/resolvers/pedido.resolvers';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import { crearPedido, obtenerPedidoPorId } from '../../src/services/pedidos.service';
import type { Mesa, Pedido, PedidoItem, ProductoConPrecio } from '../../src/tipos';
import { ErrorValidacion } from '../../src/validacion';

const REGEX_ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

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

describe('011 — Nivel Unitario: obtenerPedidoPorId, esquemaIdPedido y helpers de Pedido/ItemPedido', () => {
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

  it('CA-1: obtenerPedidoPorId devuelve la fila del pedido existente con sus campos de dominio', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const creado = await crearPedido({
      mesaId: mesa4.id,
      items: [
        { productoId: espresso.id, cantidad: 2 },
        { productoId: muffin.id, cantidad: 1 },
      ],
    });
    pedidosCreados.push(creado.id);

    const encontrado = await obtenerPedidoPorId(creado.id);

    expect(encontrado).not.toBeNull();
    expect(encontrado?.id).toBe(creado.id);
    expect(encontrado?.mesa_id).toBe(mesa4.id);
    expect(encontrado?.estado).toBe('pendiente');
    expect(Number(encontrado?.total)).toBe(17220);
    expect(encontrado?.creado_en).toBeInstanceOf(Date);
  });

  it('CA-3: obtenerPedidoPorId devuelve null cuando el id valido no existe en la base', async () => {
    expect(await obtenerPedidoPorId(2147483647)).toBeNull();
    expect(await obtenerPedidoPorId(999999)).toBeNull();
  });

  it('CA-4: obtenerPedidoPorId rechaza ids no positivos o fuera de INT4 con ErrorValidacion', async () => {
    const mensajeEsperado = 'El identificador del pedido no es válido.';

    for (const invalido of [0, -1, 1.5, 2147483648, 9999999999, Number.NaN]) {
      await expect(obtenerPedidoPorId(invalido)).rejects.toThrow(
        new ErrorValidacion(mensajeEsperado)
      );
    }
  });

  it('CA-7: obtenerPedidoPorId ejecuta consulta SQL 100% parametrizada', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    await obtenerPedidoPorId(2147483647);

    expect(espiaQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = espiaQuery.mock.calls[0];
    expect(sql).toContain('$1');
    expect(sql).not.toContain('${');
    expect(params).toEqual([2147483647]);
  });

  it('CA-4: esquemaIdPedido rechaza ids vacios, no numericos, no positivos, overflow INT4 y payloads SQLi/XSS sin reflejar la entrada', () => {
    const mensajeEsperado = 'El identificador del pedido no es válido.';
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
      const error = errorDeRechazo(() => validarConZod(esquemaIdPedido, id));
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(mensajeEsperado);
      if (id.length > 0) {
        expect(error.mensaje).not.toContain(id);
      }
    }

    expect(validarConZod(esquemaIdPedido, '1')).toBe('1');
    expect(validarConZod(esquemaIdPedido, '2147483647')).toBe('2147483647');
  });

  it('CA-5: subtotalDeItem, totalDePedido y creadoEnDePedido normalizan valores NUMERIC y fechas a Int e ISO 8601', () => {
    const itemTexto: PedidoItem = {
      id: 1,
      pedido_id: 10,
      producto_id: 2,
      cantidad: 2,
      precio_unitario: '7360.00',
      producto_nombre: 'Espresso Mediano Colombia',
    };
    const itemNumero: PedidoItem = {
      id: 2,
      pedido_id: 10,
      producto_id: 19,
      cantidad: 3,
      precio_unitario: 2500,
      producto_nombre: 'Muffin de chocolate',
    };

    expect(subtotalDeItem(itemTexto)).toBe(14720);
    expect(subtotalDeItem(itemNumero)).toBe(7500);

    const fecha = new Date('2026-12-16T12:30:00.000Z');
    const pedido: Pedido = {
      id: 10,
      mesa: '4',
      mesa_id: 4,
      cliente: null,
      estado: 'pendiente',
      total: '17220.00',
      creado_en: fecha,
    };

    expect(totalDePedido(pedido)).toBe(17220);
    expect(creadoEnDePedido(pedido)).toBe('2026-12-16T12:30:00.000Z');
    expect(creadoEnDePedido(pedido)).toMatch(REGEX_ISO_8601);
  });
});
