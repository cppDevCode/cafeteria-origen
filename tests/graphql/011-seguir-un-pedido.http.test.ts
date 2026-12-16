import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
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

const MUTACION_CREAR_PEDIDO = `
  mutation CrearPedido($input: NuevoPedidoInput!) {
    crearPedido(input: $input) {
      id
      estado
      total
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

describe('011 — Nivel Integración HTTP: POST /graphql Query.pedido sin sesión', () => {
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

  it('CA-7: cliente anonimo consulta un pedido completo por POST /graphql con HTTP 200', async () => {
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

    const res = await enviarPost(QUERY_CONSULTAR_PEDIDO, { id: String(creado.id) });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.pedido).toMatchObject({
      id: String(creado.id),
      estado: 'PENDIENTE',
      total: 17220,
      mesa: { id: String(mesa4.id), numero: 4 },
      items: [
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
      ],
    });
    expect(res.body.data.pedido.creadoEn).toMatch(REGEX_ISO_8601);
  });

  it('CA-3: POST /graphql pedido con id inexistente devuelve data.pedido null con HTTP 200', async () => {
    const res = await enviarPost(QUERY_CONSULTAR_PEDIDO, { id: '2147483647' });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.pedido).toBeNull();
  });

  it('CA-4: POST /graphql pedido con id invalido o XSS devuelve BAD_USER_INPUT sin reflejar la entrada', async () => {
    const payloadXss = '<script>alert(1)</script>';
    const resXss = await enviarPost(QUERY_CONSULTAR_PEDIDO, { id: payloadXss });

    expect(resXss.status).toBe(200);
    expect(resXss.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resXss.body.errors[0].message).toBe('El identificador del pedido no es válido.');
    expect(JSON.stringify(resXss.body.errors)).not.toContain('script');

    const resOverflow = await enviarPost(QUERY_CONSULTAR_PEDIDO, { id: '2147483648' });

    expect(resOverflow.status).toBe(200);
    expect(resOverflow.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resOverflow.body.errors[0].message).toBe('El identificador del pedido no es válido.');
    expect(JSON.stringify(resOverflow.body.errors)).not.toContain('2147483648');
  });

  it('CA-6: flujo HTTP crearPedido seguido de ConsultarPedido replica los casos de tests/pedidos.test.ts', async () => {
    const espressoPocilloCol = await buscarProducto('Espresso Pocillo Colombia'); // $5740
    const muffin = await buscarProducto('Muffin de chocolate'); // $2500
    const mesa3 = await buscarMesaPorNumero(3);

    const creado = await enviarPost(MUTACION_CREAR_PEDIDO, {
      input: {
        mesaId: mesa3.id,
        items: [
          { productoId: String(espressoPocilloCol.id), cantidad: 2 },
          { productoId: String(muffin.id), cantidad: 1 },
        ],
      },
    });

    expect(creado.status).toBe(200);
    expect(creado.body.errors).toBeUndefined();
    const pedidoId = String(creado.body.data.crearPedido.id);
    pedidosCreados.push(Number(pedidoId));

    const seguido = await enviarPost(QUERY_CONSULTAR_PEDIDO, { id: pedidoId });

    expect(seguido.status).toBe(200);
    expect(seguido.body.errors).toBeUndefined();
    expect(seguido.body.data.pedido).toMatchObject({
      id: pedidoId,
      estado: 'PENDIENTE',
      total: 13980,
      mesa: { id: String(mesa3.id), numero: 3 },
      items: [
        {
          cantidad: 2,
          subtotal: 11480,
          producto: {
            id: String(espressoPocilloCol.id),
            nombre: 'Espresso Pocillo Colombia',
            precio: 5740,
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
      ],
    });
    expect(seguido.body.data.pedido.creadoEn).toMatch(REGEX_ISO_8601);
  });
});
