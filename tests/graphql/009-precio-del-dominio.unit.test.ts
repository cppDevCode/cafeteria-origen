import { beforeAll, describe, expect, it } from 'vitest';

import { NOTAS_ORIGEN, calcularPrecio } from '../../src/catalogo';
import {
  gramosCafeDeProducto,
  precioDeProducto,
  tamanioDeProducto,
  tipoDeProducto,
  tipoDominioAGraphQL,
  tipoGraphQLADominio,
} from '../../src/graphql/resolvers/producto.resolvers';
import { inicializarBase } from '../../src/inicializar';
import { listar, obtenerVariedad } from '../../src/services/catalogo.service';
import type { ProductoConPrecio } from '../../src/tipos';

const MEDIANO_COLOMBIA: ProductoConPrecio = {
  id: 5,
  nombre: 'Espresso Mediano Colombia',
  tipo: 'espresso',
  variedad: 'Colombia',
  tamano: 'Mediano',
  gramos: 27,
  precio_base: '2500.00',
  precio_por_gramo: '180.00',
  descripcion: '27 g de café Colombia.',
  activo: true,
  precio: 7360,
};

const MUFFIN: ProductoConPrecio = {
  id: 20,
  nombre: 'Muffin de chocolate',
  tipo: 'pasteleria',
  variedad: null,
  tamano: null,
  gramos: null,
  precio_base: '2500.00',
  precio_por_gramo: '0.00',
  descripcion: 'Muffin recién horneado.',
  activo: true,
  precio: 2500,
};

describe('009 — Nivel Unitario: campos de Producto, obtenerVariedad y calcularPrecio()', () => {
  beforeAll(async () => {
    await inicializarBase();
  });

  it('CA-1: Producto.precio devuelve el precio calculado por calcularPrecio() para Espresso Mediano Colombia (7360)', async () => {
    expect(calcularPrecio(MEDIANO_COLOMBIA)).toBe(7360);
    expect(precioDeProducto(MEDIANO_COLOMBIA)).toBe(7360);

    const [desdeServicio] = await listar({ tipo: 'espresso', origen: 'Colombia', texto: 'mediano' });
    expect(precioDeProducto(desdeServicio)).toBe(calcularPrecio(desdeServicio));
  });

  it('CA-3: obtenerVariedad devuelve nombre y nota de cata de NOTAS_ORIGEN para Brasil, Colombia y Etiopia', () => {
    for (const origen of ['Brasil', 'Colombia', 'Etiopía'] as const) {
      expect(obtenerVariedad(origen)).toEqual({ nombre: origen, descripcion: NOTAS_ORIGEN[origen] });
    }
  });

  it('CA-4: obtenerVariedad devuelve null para null', () => {
    expect(obtenerVariedad(null)).toBeNull();
  });

  it('CA-3: obtenerVariedad devuelve null para un origen fuera de NOTAS_ORIGEN sin lanzar error', () => {
    expect(obtenerVariedad('Kenia')).toBeNull();
    expect(obtenerVariedad('constructor')).toBeNull();
  });

  it('CA-5: Producto.tamanio y Producto.gramosCafe devuelven los datos de la fila y null en pasteleria', () => {
    expect(tamanioDeProducto(MEDIANO_COLOMBIA)).toBe('Mediano');
    expect(gramosCafeDeProducto(MEDIANO_COLOMBIA)).toBe(27);
    expect(tamanioDeProducto(MUFFIN)).toBeNull();
    expect(gramosCafeDeProducto(MUFFIN)).toBeNull();
  });

  it('CA-6: Producto.tipo traduce cada tipo de dominio al enum GraphQL y los traductores son inversos', () => {
    expect(tipoDeProducto(MEDIANO_COLOMBIA)).toBe('EXPRESO');
    expect(tipoDeProducto({ ...MEDIANO_COLOMBIA, tipo: 'filtrado' })).toBe('FILTRADO');
    expect(tipoDeProducto(MUFFIN)).toBe('PASTELERIA');
    for (const tipo of ['espresso', 'filtrado', 'pasteleria'] as const) {
      expect(tipoGraphQLADominio(tipoDominioAGraphQL(tipo))).toBe(tipo);
    }
  });
});
