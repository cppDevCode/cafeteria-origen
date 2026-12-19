import crypto from 'crypto';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import app from '../../src/app';
import * as db from '../../src/db';
import { inicializarBase } from '../../src/inicializar';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
import { crear as crearProducto, listar as listarProductos } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio, Rol } from '../../src/tipos';

const QUERY_LISTAR_PEDIDOS_HTTP = `
  query ListarPedidosHttp003 {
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

const QUERY_CONSULTAR_PEDIDO_HTTP = `
  query ConsultarPedidoHttp003($id: ID!) {
    pedido(id: $id) {
      id
      items {
        cantidad
        producto {
          id
          nombre
          precio
        }
      }
    }
  }
`;

function crearSesionActiva(rol: Rol): string {
  const sid = crypto.randomBytes(32).toString('hex');
  sesiones.set(sid, {
    usuario: {
      id: 1,
      username: `usuario_${rol}_003`,
      rol,
      nombre: `Usuario ${rol}`,
    },
    creadaEn: Date.now(),
    expiraEn: Date.now() + TTL_SESION_MS,
  });
  return sid;
}

interface ProductoHttp {
  readonly id: string;
  readonly nombre: string;
  readonly precio: number;
}

interface ItemHttp {
  readonly cantidad: number;
  readonly subtotal: number;
  readonly producto: ProductoHttp;
}

interface PedidoHttp {
  readonly id: string;
  readonly total: number;
  readonly items: readonly ItemHttp[];
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

async function obtenerMesasBase(): Promise<Mesa[]> {
  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas ORDER BY numero ASC'
  );
  return rows;
}

async function obtenerProductosBase(): Promise<ProductoConPrecio[]> {
  return listarProductos({});
}

describe('003 — Nivel Integración HTTP: POST /graphql sin consultas N+1 ni caché compartida', () => {
  const pedidosCreados: number[] = [];
  const productosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  beforeEach(() => {
    sesiones.clear();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    sesiones.clear();
    for (const pedidoId of pedidosCreados.splice(0)) {
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    for (const productoId of productosCreados.splice(0)) {
      await db.query('DELETE FROM productos WHERE id = $1', [productoId]);
    }
  });

  it('CA-1: POST /graphql con 20 pedidos con múltiples ítems, productos y mesas ejecuta <= 4 consultas SQL y devuelve precios exactos', async () => {
    await db.query('DELETE FROM pedidos');
    const mesas = await obtenerMesasBase();
    const productos = await obtenerProductosBase();
    const preciosPorId = new Map(productos.map((p) => [p.id, calcularPrecio(p)]));

    for (let i = 0; i < 20; i += 1) {
      const p1 = productos[i % productos.length];
      const p2 = productos[(i + 2) % productos.length];
      const p3 = productos[(i + 3) % productos.length];
      const creado = await crearPedido({
        mesaId: mesas[i % mesas.length].id,
        items: [
          { productoId: p1.id, cantidad: 1 },
          { productoId: p2.id, cantidad: 2 },
          { productoId: p3.id, cantidad: 1 },
        ],
      });
      pedidosCreados.push(creado.id);
    }

    const sid = crearSesionActiva('barista');
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({ query: QUERY_LISTAR_PEDIDOS_HTTP });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();

    const pedidos = res.body.data?.pedidos as PedidoHttp[];
    expect(Array.isArray(pedidos)).toBe(true);
    expect(pedidos).toHaveLength(20);

    for (const pedido of pedidos) {
      expect(pedido.items).toHaveLength(3);
      for (const item of pedido.items) {
        const precioEsperado = preciosPorId.get(Number(item.producto.id));
        expect(item.producto.precio).toBe(precioEsperado);
      }
    }

    expect(espiaQuery.mock.calls.length).toBeLessThanOrEqual(4);
    const consultasSql = espiaQuery.mock.calls.map(([sql]) => String(sql));
    expect(consultasSql.every((sql) => !sql.includes('${'))).toBe(true);
    expect(consultasSql.filter((sql) => sql.includes('= ANY($1)'))).toHaveLength(3);
  });

  it('CA-2: dos peticiones POST /graphql independientes no comparten caché y la segunda refleja actualizaciones en DB', async () => {
    const nombreInicial = `Espresso Http A 003 ${Date.now()}`;
    const temporal = await crearProducto({
      nombre: nombreInicial,
      tipo: 'espresso',
      variedad: 'Colombia',
      tamano: 'Mediano',
      gramos: 27,
      precio_base: 2500,
      precio_por_gramo: 180,
      descripcion: 'Prueba de aislamiento HTTP',
    });
    productosCreados.push(temporal.id);

    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: temporal.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    const res1 = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: QUERY_CONSULTAR_PEDIDO_HTTP,
        variables: { id: String(pedido.id) },
      });

    expect(res1.status).toBe(200);
    expect(res1.body.errors).toBeUndefined();
    expect(res1.body.data?.pedido?.items?.[0]?.producto?.nombre).toBe(nombreInicial);

    const nombreActualizado = `Espresso Http B 003 ${Date.now()}`;
    await db.query('UPDATE productos SET nombre = $1 WHERE id = $2', [
      nombreActualizado,
      temporal.id,
    ]);

    const espiaQuery = vi.spyOn(db, 'query');
    const res2 = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: QUERY_CONSULTAR_PEDIDO_HTTP,
        variables: { id: String(pedido.id) },
      });

    expect(res2.status).toBe(200);
    expect(res2.body.errors).toBeUndefined();
    expect(espiaQuery).toHaveBeenCalled();
    expect(res2.body.data?.pedido?.items?.[0]?.producto?.nombre).toBe(nombreActualizado);
  });

  it('CA-5: POST /graphql rechaza Query.pedidos para anónimo (UNAUTHENTICATED) y CLIENTE (FORBIDDEN) sin invocar loaders', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resAnonimo = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: QUERY_LISTAR_PEDIDOS_HTTP });

    expect(resAnonimo.status).toBe(200);
    expect(esObjeto(resAnonimo.body)).toBe(true);
    expect(resAnonimo.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const sidCliente = crearSesionActiva('cliente');
    const resCliente = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidCliente}`)
      .send({ query: QUERY_LISTAR_PEDIDOS_HTTP });

    expect(resCliente.status).toBe(200);
    expect(resCliente.body.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
