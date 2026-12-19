import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { inicializarBase } from '../../src/inicializar';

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
      precio
    }
  }
`;

const NOMBRE_INACTIVO = 'Espresso Mediano Colombia Inactivo 008';

async function consultar(query: string, variables: Record<string, unknown>) {
  return request(app).post('/graphql').set('Content-Type', 'application/json').send({ query, variables });
}

describe('008 — Nivel Integración HTTP: POST /graphql productos y producto sin sesión', () => {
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
    await db.query('DELETE FROM productos WHERE nombre = $1', [NOMBRE_INACTIVO]);
  });

  it('CA-9: anonimo consulta productos y producto por POST /graphql con HTTP 200', async () => {
    const lista = await consultar(QUERY_PRODUCTOS, {
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: 'mediano' },
    });

    expect(lista.status).toBe(200);
    expect(lista.body.errors).toBeUndefined();
    expect(lista.body.data.productos).toHaveLength(1);
    expect(lista.body.data.productos[0]).toMatchObject({ nombre: 'Espresso Mediano Colombia', precio: 7360 });

    const unico = await consultar(QUERY_PRODUCTO, { id: lista.body.data.productos[0].id });

    expect(unico.status).toBe(200);
    expect(unico.body.errors).toBeUndefined();
    expect(unico.body.data.producto).toMatchObject({ nombre: 'Espresso Mediano Colombia', precio: 7360 });
  });

  it('CA-4: inyeccion SQL en variables de la query HTTP es inocua', async () => {
    const res = await consultar(QUERY_PRODUCTOS, {
      filtro: { texto: "'; DROP TABLE productos; --", origen: "' OR 1=1 --" },
    });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.productos).toEqual([]);

    const todos = await consultar(QUERY_PRODUCTOS, {});
    expect(todos.body.data.productos).toHaveLength(20);
  });

  it('CA-5: filtro invalido por HTTP responde BAD_USER_INPUT en errors', async () => {
    const res = await consultar(QUERY_PRODUCTOS, { filtro: { precioMax: -1 } });

    expect(res.status).toBe(200);
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(res.body.errors[0].message).toBe('El precio máximo debe ser un entero entre 0 y 1000000.');
  });

  it('CA-8: id invalido por HTTP responde BAD_USER_INPUT sin reflejar el valor', async () => {
    const res = await consultar(QUERY_PRODUCTO, { id: '<script>alert(1)</script>' });

    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(JSON.stringify(res.body.errors)).not.toContain('script');
  });

  it('CA-7: producto inexistente por HTTP devuelve data.producto null', async () => {
    const res = await consultar(QUERY_PRODUCTO, { id: '2147483647' });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.producto).toBeNull();
  });
});
