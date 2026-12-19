import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import {
  MENSAJE_LIMITE_COSTO,
  MENSAJE_LIMITE_LISTADO,
} from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, ProductoConPrecio, UsuarioSesion } from '../../src/tipos';

const AUTOR_RESENA_TEST = '__test_013_resolver__';

const QUERY_COSTOSA_ANIDADA = `
  query ListadosAnidadosCostosos {
    pedidos {
      mesa {
        pedidos {
          items {
            producto {
              nombre
            }
          }
        }
      }
    }
  }
`;

const QUERY_COSTOSA_FRAGMENTOS = `
  fragment PedidoCompletoF28 on Pedido {
    id estado total creadoEn
    mesa { id numero }
    items {
      cantidad subtotal
      producto {
        id nombre precio tipo
        variedad { nombre descripcion }
      }
    }
  }
  query CostoOcultoFragmentos {
    a1: pedidos { ...PedidoCompletoF28 }
    a2: pedidos { ...PedidoCompletoF28 }
  }
`;

const QUERY_PRODUCTOS_LIMIT = `
  query ListarProductosConLimite($filtro: FiltroProductos, $limit: Int) {
    productos(filtro: $filtro, limit: $limit) {
      id
      nombre
      precio
    }
  }
`;

const QUERY_RESENAS_LIMIT = `
  query ListarResenasConLimite($limit: Int) {
    resenas(limit: $limit) {
      id
      autor
      texto
      puntaje
    }
  }
`;

const QUERY_USUARIOS_LIMIT = `
  query ListarUsuariosConLimite($limit: Int) {
    usuarios(limit: $limit) {
      id
      usuario
      rol
    }
  }
`;

const QUERY_PEDIDO_COMPLETO = `
  query ConsultarPedidoF28($id: ID!) {
    pedido(id: $id) {
      id estado total creadoEn
      mesa { id numero }
      items {
        cantidad subtotal
        producto { id nombre precio variedad { nombre descripcion } }
      }
    }
  }
`;

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function contextoCon(usuario: UsuarioSesion | null): ContextoGraphQL {
  return { usuario, loaders: crearLoaders() };
}

const USUARIO_ADMIN: UsuarioSesion = {
  id: 1,
  username: 'admin',
  rol: 'admin',
  nombre: 'Administración',
};

const USUARIO_CLIENTE: UsuarioSesion = {
  id: 5,
  username: 'cliente',
  rol: 'cliente',
  nombre: 'Cliente',
};

async function ejecutar(
  query: string,
  variables: Record<string, unknown>,
  usuario: UsuarioSesion | null = null,
  entorno?: string
) {
  const servidor = crearServidorApollo(undefined, entorno ? { entorno } : undefined);
  const respuesta = await servidor.executeOperation(
    { query, variables },
    { contextValue: contextoCon(usuario) }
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

describe('013 — Nivel Resolvers: Falla #28 (limiteDeCosto y paginación limit en executeOperation)', () => {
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
    await db.query('DELETE FROM comentarios WHERE autor = $1', [AUTOR_RESENA_TEST]);
  });

  it('CA-1: executeOperation rechaza consulta costosa con TOO_MANY_REQUESTS sin tocar la base ni exponer codigoSeguridad', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(QUERY_COSTOSA_ANIDADA, {}, USUARIO_ADMIN);

    expect(resultado.data).toBeUndefined();
    expect(resultado.errors?.[0]?.extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
    expect(resultado.errors?.[0]?.message).toBe(MENSAJE_LIMITE_COSTO);
    const texto = JSON.stringify(resultado);
    expect(texto).not.toContain('codigoSeguridad');
    expect(texto).not.toContain('stacktrace');
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-2: executeOperation permite consultas legitimas de catalogo, pedido completo y listado con limit valido', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const mesa4 = await buscarMesaPorNumero(4);
    const creado = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: espresso.id, cantidad: 1 }],
    });
    pedidosCreados.push(creado.id);

    const resCatalogo = await ejecutar(QUERY_PRODUCTOS_LIMIT, { limit: 100 });
    expect(resCatalogo.errors).toBeUndefined();
    expect(esObjeto(resCatalogo.data) && Array.isArray(resCatalogo.data.productos)).toBe(true);

    const resPedido = await ejecutar(QUERY_PEDIDO_COMPLETO, { id: String(creado.id) });
    expect(resPedido.errors).toBeUndefined();
    expect(esObjeto(resPedido.data) && esObjeto(resPedido.data.pedido)).toBe(true);
  });

  it('CA-3: executeOperation rechaza costo excesivo oculto en fragmentos nombrados repetidos sin tocar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(QUERY_COSTOSA_FRAGMENTOS, {}, USUARIO_ADMIN);

    expect(resultado.data).toBeUndefined();
    expect(resultado.errors?.[0]?.extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
    expect(resultado.errors?.[0]?.message).toBe(MENSAJE_LIMITE_COSTO);
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-4: executeOperation rechaza limit 500, 101, 0 y negativo con BAD_USER_INPUT en productos, resenas y usuarios', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    for (const limit of [500, 101, 0, -5]) {
      const resProd = await ejecutar(QUERY_PRODUCTOS_LIMIT, { limit });
      expect(resProd.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resProd.errors?.[0]?.message).toBe(MENSAJE_LIMITE_LISTADO);

      const resResenas = await ejecutar(QUERY_RESENAS_LIMIT, { limit });
      expect(resResenas.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resResenas.errors?.[0]?.message).toBe(MENSAJE_LIMITE_LISTADO);

      const resUsuarios = await ejecutar(QUERY_USUARIOS_LIMIT, { limit }, USUARIO_ADMIN);
      expect(resUsuarios.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resUsuarios.errors?.[0]?.message).toBe(MENSAJE_LIMITE_LISTADO);
    }

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-5: executeOperation aplica limit valido tras filtros de productos y en resenas y usuarios', async () => {
    const resProductos = await ejecutar(QUERY_PRODUCTOS_LIMIT, { limit: 3 });
    expect(resProductos.errors).toBeUndefined();
    if (!esObjeto(resProductos.data) || !Array.isArray(resProductos.data.productos)) {
      throw new Error('Respuesta de productos invalida.');
    }
    expect(resProductos.data.productos).toHaveLength(3);

    const resProductosFiltrados = await ejecutar(QUERY_PRODUCTOS_LIMIT, {
      filtro: { precioMax: 6000 },
      limit: 2,
    });
    expect(resProductosFiltrados.errors).toBeUndefined();
    if (
      !esObjeto(resProductosFiltrados.data) ||
      !Array.isArray(resProductosFiltrados.data.productos)
    ) {
      throw new Error('Respuesta de productos filtrados invalida.');
    }
    expect(resProductosFiltrados.data.productos).toHaveLength(2);
    for (const item of resProductosFiltrados.data.productos) {
      expect(esObjeto(item) && typeof item.precio === 'number' && item.precio <= 6000).toBe(
        true
      );
    }

    for (let i = 1; i <= 4; i += 1) {
      await db.query(
        'INSERT INTO comentarios (autor, texto, calificacion) VALUES ($1, $2, $3)',
        [AUTOR_RESENA_TEST, `Resena 013 #${i}`, 5]
      );
    }
    const resResenas = await ejecutar(QUERY_RESENAS_LIMIT, { limit: 2 });
    expect(resResenas.errors).toBeUndefined();
    if (!esObjeto(resResenas.data) || !Array.isArray(resResenas.data.resenas)) {
      throw new Error('Respuesta de resenas invalida.');
    }
    expect(resResenas.data.resenas).toHaveLength(2);

    const resUsuarios = await ejecutar(QUERY_USUARIOS_LIMIT, { limit: 2 }, USUARIO_ADMIN);
    expect(resUsuarios.errors).toBeUndefined();
    if (!esObjeto(resUsuarios.data) || !Array.isArray(resUsuarios.data.usuarios)) {
      throw new Error('Respuesta de usuarios invalida.');
    }
    expect(resUsuarios.data.usuarios).toHaveLength(2);
  });

  it('CA-6: executeOperation en production preserva TOO_MANY_REQUESTS y mantiene orden de autorizacion en usuarios', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resProd = await ejecutar(QUERY_COSTOSA_ANIDADA, {}, USUARIO_ADMIN, 'production');
    expect(resProd.data).toBeUndefined();
    expect(resProd.errors?.[0]?.extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
    expect(resProd.errors?.[0]?.message).toBe(MENSAJE_LIMITE_COSTO);
    const cuerpo = JSON.stringify(resProd);
    expect(cuerpo).not.toContain('codigoSeguridad');
    expect(cuerpo).not.toContain('stacktrace');
    expect(cuerpo).not.toContain('pedidos');

    const resAnonimo = await ejecutar(QUERY_USUARIOS_LIMIT, { limit: 500 }, null);
    expect(resAnonimo.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const resCliente = await ejecutar(QUERY_USUARIOS_LIMIT, { limit: 500 }, USUARIO_CLIENTE);
    expect(resCliente.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');

    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
