import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { inicializarBase } from '../../src/inicializar';
import {
  MUTATION_CREAR_PEDIDO,
  MUTATION_CREAR_RESENA,
  QUERY_CONSULTAR_PEDIDO,
  QUERY_LISTAR_PRODUCTOS_MENU,
  QUERY_LISTAR_RESENAS,
} from '../../src/public/js/app.js';
import { consultar, ErrorGraphQL } from '../../src/public/js/graphql.js';
import { listar } from '../../src/services/catalogo.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

function crearFetchSobreExpress() {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const metodo = (init?.method ?? 'GET').toUpperCase();
    const cabeceras = (init?.headers ?? {}) as Record<string, string>;

    let peticion =
      metodo === 'POST' ? request(app).post(url) : request(app).get(url);

    for (const [clave, valor] of Object.entries(cabeceras)) {
      peticion = peticion.set(clave, valor);
    }

    const res = init?.body ? await peticion.send(String(init.body)) : await peticion;

    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: async () => res.body,
    } as Response;
  });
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

describe('014 — Nivel Integración HTTP: activos estáticos y operaciones de app.js sobre POST /graphql', () => {
  const pedidosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  it('CA-6: Express sirve index.html (con script type module sin inline), graphql.js y app.js con HTTP 200', async () => {
    const resIndex = await request(app).get('/');
    expect(resIndex.status).toBe(200);
    expect(resIndex.text).toContain('Origen');
    expect(resIndex.text).toMatch(/<script\s+type="module"\s+src="\/js\/app\.js"><\/script>/);
    expect(resIndex.text).not.toMatch(/\son(?:click|submit|change|input)=/i);

    const resGraphql = await request(app).get('/js/graphql.js');
    expect(resGraphql.status).toBe(200);
    expect(resGraphql.text).toContain('export async function consultar');
    expect(resGraphql.text).toContain('export async function subirImagenAdmin');

    const resApp = await request(app).get('/js/app.js');
    expect(resApp.status).toBe(200);
    expect(resApp.text).toContain('ListarProductosMenu');
  });

  it('CA-2: consultar(QUERY_LISTAR_PRODUCTOS_MENU) contra POST /graphql devuelve menu filtrado sin gramosCafe', async () => {
    vi.stubGlobal('fetch', crearFetchSobreExpress());

    const data = await consultar<{
      productos: Array<Record<string, unknown>>;
    }>(QUERY_LISTAR_PRODUCTOS_MENU, {
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: 'mediano' },
    });

    expect(data.productos).toHaveLength(1);
    expect(data.productos[0]).toMatchObject({
      nombre: 'Espresso Mediano Colombia',
      tipo: 'EXPRESO',
      tamanio: 'Mediano',
      precio: 7360,
      variedad: {
        nombre: 'Colombia',
        descripcion: 'Acidez media, cuerpo equilibrado, notas cítricas y florales.',
      },
    });
    expect('gramosCafe' in data.productos[0]).toBe(false);
  });

  it('CA-4: consultar(MUTATION_CREAR_PEDIDO) y ConsultarPedido funcionan contra POST /graphql con mesa 4 y total 17220', async () => {
    vi.stubGlobal('fetch', crearFetchSobreExpress());
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const creado = await consultar<{
      crearPedido: {
        id: string;
        estado: string;
        total: number;
        mesa: { id: string; numero: number } | null;
      };
    }>(MUTATION_CREAR_PEDIDO, {
      input: {
        mesaId: mesa4.id,
        items: [
          { productoId: String(espresso.id), cantidad: 2 },
          { productoId: String(muffin.id), cantidad: 1 },
        ],
      },
    });

    pedidosCreados.push(Number(creado.crearPedido.id));
    expect(creado.crearPedido.estado).toBe('PENDIENTE');
    expect(creado.crearPedido.total).toBe(17220);
    expect(creado.crearPedido.mesa).toEqual({ id: String(mesa4.id), numero: 4 });

    const seguimiento = await consultar<{
      pedido: {
        id: string;
        estado: string;
        total: number;
        mesa: { numero: number } | null;
        items: Array<{ cantidad: number; subtotal: number; producto: { nombre: string } }>;
      } | null;
    }>(QUERY_CONSULTAR_PEDIDO, { id: creado.crearPedido.id });

    expect(seguimiento.pedido).toMatchObject({
      id: creado.crearPedido.id,
      estado: 'PENDIENTE',
      total: 17220,
      mesa: { numero: 4 },
    });
    expect(seguimiento.pedido?.items).toHaveLength(2);
  });

  it('CA-3: consultar(MUTATION_CREAR_PEDIDO) con cantidad invalida lanza ErrorGraphQL pese a HTTP 200', async () => {
    vi.stubGlobal('fetch', crearFetchSobreExpress());
    const muffin = await buscarProducto('Muffin de chocolate');

    let capturado: unknown = null;
    try {
      await consultar(MUTATION_CREAR_PEDIDO, {
        input: {
          mesaId: null,
          items: [{ productoId: String(muffin.id), cantidad: 0 }],
        },
      });
    } catch (err: unknown) {
      capturado = err;
    }

    expect(capturado).toBeInstanceOf(ErrorGraphQL);
    if (capturado instanceof ErrorGraphQL) {
      expect(capturado.status).toBe(200);
      expect(capturado.code).toBe('BAD_USER_INPUT');
      expect(capturado.message).toBe(
        'La cantidad de cada ítem debe ser un entero entre 1 y 20.'
      );
    }
  });

  it('CA-5: consultar(QUERY_LISTAR_RESENAS) y MUTATION_CREAR_RESENA rechazan anonimo con UNAUTHENTICATED', async () => {
    vi.stubGlobal('fetch', crearFetchSobreExpress());

    const lista = await consultar<{ resenas: unknown[] }>(QUERY_LISTAR_RESENAS);
    expect(Array.isArray(lista.resenas)).toBe(true);

    let capturado: unknown = null;
    try {
      await consultar(MUTATION_CREAR_RESENA, { texto: 'Muy rico café', puntaje: 5 });
    } catch (err: unknown) {
      capturado = err;
    }

    expect(capturado).toBeInstanceOf(ErrorGraphQL);
    if (capturado instanceof ErrorGraphQL) {
      expect(capturado.code).toBe('UNAUTHENTICATED');
      expect(capturado.message).toBe(
        'Necesitás iniciar sesión para realizar esta operación.'
      );
    }
  });
});
