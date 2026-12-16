import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { MENSAJE_VARIABLES_INVALIDAS } from '../../src/graphql/seguridad';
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
          precio
        }
      }
    }
  }
`;

const REGEX_ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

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

async function contarPedidos(): Promise<number> {
  const { rows } = await db.query<{ id: number }>('SELECT id FROM pedidos');
  return rows.length;
}

describe('010 — Nivel Integración HTTP: POST /graphql crearPedido sin sesión y rechazo por GET', () => {
  const pedidosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  it('CA-8: cliente anonimo crea un pedido con mesa por POST /graphql con HTTP 200 y total 17220', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const res = await enviarPost(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: mesa4.id,
        items: [
          { productoId: String(espresso.id), cantidad: 2 },
          { productoId: String(muffin.id), cantidad: 1 },
        ],
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    const pedido = res.body.data.crearPedido;
    pedidosCreados.push(Number(pedido.id));

    expect(pedido.estado).toBe('PENDIENTE');
    expect(pedido.total).toBe(17220);
    expect(pedido.creadoEn).toMatch(REGEX_ISO_8601);
    expect(pedido.mesa).toEqual({ id: String(mesa4.id), numero: 4 });
    expect(pedido.items).toEqual([
      {
        cantidad: 2,
        subtotal: 14720,
        producto: {
          id: String(espresso.id),
          nombre: 'Espresso Mediano Colombia',
          precio: 7360,
        },
      },
      {
        cantidad: 1,
        subtotal: 2500,
        producto: {
          id: String(muffin.id),
          nombre: 'Muffin de chocolate',
          precio: 2500,
        },
      },
    ]);
  });

  it('CA-2: cliente anonimo crea un pedido para retirar en barra sin mesaId por POST /graphql', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');

    const res = await enviarPost(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: null,
        items: [{ productoId: String(muffin.id), cantidad: 1 }],
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    const pedido = res.body.data.crearPedido;
    pedidosCreados.push(Number(pedido.id));

    expect(pedido.estado).toBe('PENDIENTE');
    expect(pedido.mesa).toBeNull();
    expect(pedido.total).toBe(2500);
  });

  it('CA-4: POST /graphql rechaza cantidad invalida (0, decimal, 21) con BAD_USER_INPUT en castellano', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const antes = await contarPedidos();

    for (const cantidad of [0, 21]) {
      const res = await enviarPost(MUTACION_CREAR_PEDIDO, {
        input: {
          mesaId: null,
          items: [{ productoId: String(muffin.id), cantidad }],
        },
      });
      expect(res.status).toBe(200);
      expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
      expect(res.body.errors[0].message).toBe(
        'La cantidad de cada ítem debe ser un entero entre 1 y 20.'
      );
    }

    const decimal = await enviarPost(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: null,
        items: [{ productoId: String(muffin.id), cantidad: 1.5 }],
      },
    });
    expect([200, 400]).toContain(decimal.status);
    expect(decimal.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(decimal.body.errors[0].message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(JSON.stringify(decimal.body.errors)).not.toContain('1.5');

    expect(await contarPedidos()).toBe(antes);
  });

  it('CA-8: GET /graphql rechaza la mutacion crearPedido sin crear ningun pedido', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const antes = await contarPedidos();
    const mutacion = `mutation CrearPedido { crearPedido(input: { items: [{ productoId: "${muffin.id}", cantidad: 1 }] }) { id } }`;

    const res = await request(app).get('/graphql').query({ query: mutacion });

    expect(res.status).toBe(405);
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(res.body.errors[0].message).toBe(
      'Las mutaciones solo se aceptan mediante POST /graphql.'
    );
    expect(await contarPedidos()).toBe(antes);
  });
});
