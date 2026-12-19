import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import { NOTAS_ORIGEN } from '../../src/catalogo';
import app from '../../src/app';
import { inicializarBase } from '../../src/inicializar';

const QUERY_PRODUCTOS_COMPLETA = `
  query ListarProductosCompleto($filtro: FiltroProductos) {
    productos(filtro: $filtro) {
      id
      nombre
      tipo
      precio
      tamanio
      gramosCafe
      variedad {
        nombre
        descripcion
      }
    }
  }
`;

const QUERY_PRODUCTO_COMPLETO = `
  query ObtenerProductoCompleto($id: ID!) {
    producto(id: $id) {
      nombre
      tipo
      precio
      tamanio
      gramosCafe
      variedad {
        nombre
        descripcion
      }
    }
  }
`;

async function consultar(query: string, variables: Record<string, unknown>) {
  return request(app).post('/graphql').set('Content-Type', 'application/json').send({ query, variables });
}

describe('009 — Nivel Integración HTTP: POST /graphql campos de Producto sin sesión', () => {
  beforeAll(async () => {
    await inicializarBase();
  });

  it('CA-8: anonimo consulta todos los campos de Producto por POST /graphql con HTTP 200', async () => {
    const lista = await consultar(QUERY_PRODUCTOS_COMPLETA, {
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: 'mediano' },
    });

    expect(lista.status).toBe(200);
    expect(lista.body.errors).toBeUndefined();
    expect(lista.body.data.productos).toHaveLength(1);

    const unico = await consultar(QUERY_PRODUCTO_COMPLETO, { id: lista.body.data.productos[0].id });

    expect(unico.status).toBe(200);
    expect(unico.body.errors).toBeUndefined();
    expect(unico.body.data.producto).toEqual({
      nombre: 'Espresso Mediano Colombia',
      tipo: 'EXPRESO',
      precio: 7360,
      tamanio: 'Mediano',
      gramosCafe: 27,
      variedad: { nombre: 'Colombia', descripcion: NOTAS_ORIGEN.Colombia },
    });
  });

  it('CA-1: POST /graphql devuelve precio 7360 para Espresso Mediano Colombia', async () => {
    const res = await consultar(QUERY_PRODUCTOS_COMPLETA, {
      filtro: { texto: 'Espresso Mediano Colombia' },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.productos[0].precio).toBe(7360);
  });

  it('CA-4: POST /graphql devuelve null en variedad de pasteleria', async () => {
    const res = await consultar(QUERY_PRODUCTOS_COMPLETA, { filtro: { tipo: 'PASTELERIA' } });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.productos).toHaveLength(2);
    for (const postre of res.body.data.productos) {
      expect(postre.variedad).toBeNull();
      expect(postre.tamanio).toBeNull();
      expect(postre.gramosCafe).toBeNull();
    }
  });
});
