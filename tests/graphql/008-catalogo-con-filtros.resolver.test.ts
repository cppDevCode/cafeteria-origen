import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar } from '../../src/services/catalogo.service';

const QUERY_PRODUCTOS = `
  query ListarProductos($filtro: FiltroProductos) {
    productos(filtro: $filtro) {
      id
      nombre
      tipo
      precio
    }
  }
`;

const QUERY_PRODUCTO = `
  query ObtenerProducto($id: ID!) {
    producto(id: $id) {
      id
      nombre
      tipo
      precio
    }
  }
`;

const NOMBRE_INACTIVO = 'Espresso Mediano Colombia Inactivo 008';

interface ProductoGraphQL {
  readonly id: string;
  readonly nombre: string;
  readonly tipo: string;
  readonly precio: number;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esProductoGraphQL(valor: unknown): valor is ProductoGraphQL {
  return (
    esObjeto(valor) &&
    typeof valor.id === 'string' &&
    typeof valor.nombre === 'string' &&
    typeof valor.tipo === 'string' &&
    typeof valor.precio === 'number'
  );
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

function productosDe(data: unknown): ProductoGraphQL[] {
  if (!esObjeto(data) || !Array.isArray(data.productos)) {
    throw new Error('La respuesta no contiene productos.');
  }
  const lista: unknown[] = data.productos;
  return lista.filter(esProductoGraphQL);
}

function productoDe(data: unknown): ProductoGraphQL | null {
  if (!esObjeto(data)) throw new Error('La respuesta no contiene data.');
  return esProductoGraphQL(data.producto) ? data.producto : null;
}

describe('008 — Nivel Resolvers: Query.productos y Query.producto con executeOperation', () => {
  beforeAll(async () => {
    await inicializarBase();
  });

  beforeEach(async () => {
    await db.query(
      `INSERT INTO productos
         (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion, activo)
       VALUES ($1, 'espresso', 'Colombia', 'Mediano', 27, 2500, 180, 'Producto inactivo de prueba 008', false)`,
      [NOMBRE_INACTIVO]
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.query('DELETE FROM productos WHERE nombre = $1', [NOMBRE_INACTIVO]);
  });

  it('CA-1: productos combina los cuatro filtros', async () => {
    const resultado = await ejecutar(QUERY_PRODUCTOS, {
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: 'mediano', precioMax: 7360 },
    });

    expect(resultado.errors).toBeUndefined();
    const productos = productosDe(resultado.data);
    expect(productos.map((p) => p.nombre)).toEqual(['Espresso Mediano Colombia']);
  });

  it('CA-1: productos con precioMax 0 aplica el filtro y devuelve lista vacia', async () => {
    const resultado = await ejecutar(QUERY_PRODUCTOS, { filtro: { precioMax: 0 } });

    expect(resultado.errors).toBeUndefined();
    expect(productosDe(resultado.data)).toEqual([]);
  });

  it('CA-2: productos sin filtro devuelve activos con precio igual a calcularPrecio', async () => {
    const resultado = await ejecutar(QUERY_PRODUCTOS, {});

    expect(resultado.errors).toBeUndefined();
    const productos = productosDe(resultado.data);
    const esperados = await listar({});
    expect(productos.length).toBe(esperados.length);
    expect(productos.some((p) => p.nombre === NOMBRE_INACTIVO)).toBe(false);
    for (const esperado of esperados) {
      const recibido = productos.find((p) => p.id === String(esperado.id));
      expect(recibido?.precio).toBe(calcularPrecio(esperado));
    }
  });

  it('CA-3: productos expone tipo como enum GraphQL', async () => {
    const resultado = await ejecutar(QUERY_PRODUCTOS, { filtro: { tipo: 'PASTELERIA' } });

    expect(resultado.errors).toBeUndefined();
    const productos = productosDe(resultado.data);
    expect(productos.length).toBe(2);
    expect(productos.every((p) => p.tipo === 'PASTELERIA')).toBe(true);
  });

  it('CA-4: productos con inyeccion SQL en texto y origen no altera la consulta', async () => {
    const intento = "' OR 1=1 --";

    const porTexto = await ejecutar(QUERY_PRODUCTOS, { filtro: { texto: intento } });
    const porOrigen = await ejecutar(QUERY_PRODUCTOS, { filtro: { origen: intento } });

    expect(porTexto.errors).toBeUndefined();
    expect(productosDe(porTexto.data)).toEqual([]);
    expect(porOrigen.errors).toBeUndefined();
    expect(productosDe(porOrigen.data)).toEqual([]);
    expect((await listar({})).length).toBe(20);
  });

  it('CA-5: productos con filtro invalido falla con BAD_USER_INPUT y sin consultar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    const resultado = await ejecutar(QUERY_PRODUCTOS, { filtro: { precioMax: -5, texto: 'x' } });

    expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resultado.errors?.[0]?.message).toBe('El precio máximo debe ser un entero entre 0 y 1000000.');
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-6: producto devuelve el producto activo por id', async () => {
    const [esperado] = await listar({ tipo: 'espresso', origen: 'Colombia', texto: 'mediano' });

    const resultado = await ejecutar(QUERY_PRODUCTO, { id: String(esperado.id) });

    expect(resultado.errors).toBeUndefined();
    expect(productoDe(resultado.data)).toEqual({
      id: String(esperado.id),
      nombre: 'Espresso Mediano Colombia',
      tipo: 'EXPRESO',
      precio: 7360,
    });
  });

  it('CA-7: producto inexistente o inactivo devuelve null', async () => {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM productos WHERE nombre = $1', [NOMBRE_INACTIVO]);

    const inexistente = await ejecutar(QUERY_PRODUCTO, { id: '2147483647' });
    const inactivo = await ejecutar(QUERY_PRODUCTO, { id: String(rows[0].id) });

    expect(inexistente.errors).toBeUndefined();
    expect(productoDe(inexistente.data)).toBeNull();
    expect(inactivo.errors).toBeUndefined();
    expect(productoDe(inactivo.data)).toBeNull();
  });

  it('CA-8: producto con id invalido falla con BAD_USER_INPUT sin consultar la base', async () => {
    const espiaQuery = vi.spyOn(db, 'query');

    for (const id of ['abc', '-1', '1.5', '1; DROP TABLE productos', '', '9999999999']) {
      const resultado = await ejecutar(QUERY_PRODUCTO, { id });
      expect(resultado.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resultado.errors?.[0]?.message).toBe('El identificador del producto no es válido.');
      expect(resultado.errors?.[0]?.message).not.toContain(id || 'sin-valor');
    }
    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
