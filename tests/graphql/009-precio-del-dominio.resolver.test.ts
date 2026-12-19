import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { NOTAS_ORIGEN, calcularPrecio } from '../../src/catalogo';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import * as catalogoService from '../../src/services/catalogo.service';
import { listar } from '../../src/services/catalogo.service';

const QUERY_COMPLETA = `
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

const QUERY_MENU = `
  query ListarProductosMenu {
    productos {
      nombre
      precio
    }
  }
`;

interface Variedad {
  readonly nombre: string;
  readonly descripcion: string;
}

interface ProductoCompleto {
  readonly id: string;
  readonly nombre: string;
  readonly tipo: string;
  readonly precio: number;
  readonly tamanio: string | null;
  readonly gramosCafe: number | null;
  readonly variedad: Variedad | null;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esVariedad(valor: unknown): valor is Variedad {
  return esObjeto(valor) && typeof valor.nombre === 'string' && typeof valor.descripcion === 'string';
}

function esProductoCompleto(valor: unknown): valor is ProductoCompleto {
  return (
    esObjeto(valor) &&
    typeof valor.id === 'string' &&
    typeof valor.nombre === 'string' &&
    typeof valor.tipo === 'string' &&
    typeof valor.precio === 'number' &&
    (valor.tamanio === null || typeof valor.tamanio === 'string') &&
    (valor.gramosCafe === null || typeof valor.gramosCafe === 'number') &&
    (valor.variedad === null || esVariedad(valor.variedad))
  );
}

function contextoAnonimo(): ContextoGraphQL {
  return { usuario: null, loaders: crearLoaders() };
}

async function ejecutar(query: string, variables: Record<string, unknown> = {}) {
  const servidor = crearServidorApollo();
  const respuesta = await servidor.executeOperation({ query, variables }, { contextValue: contextoAnonimo() });
  if (respuesta.body.kind !== 'single') {
    throw new Error('Se esperaba una respuesta simple.');
  }
  return respuesta.body.singleResult;
}

function productosDe(data: unknown): ProductoCompleto[] {
  if (!esObjeto(data) || !Array.isArray(data.productos)) {
    throw new Error('La respuesta no contiene productos.');
  }
  const lista: unknown[] = data.productos;
  return lista.filter(esProductoCompleto);
}

describe('009 — Nivel Resolvers: campos de Producto con executeOperation', () => {
  beforeAll(async () => {
    await inicializarBase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('CA-1: productos devuelve precio 7360 para Espresso Mediano Colombia', async () => {
    const resultado = await ejecutar(QUERY_COMPLETA, {
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: 'mediano' },
    });

    expect(resultado.errors).toBeUndefined();
    const productos = productosDe(resultado.data);
    expect(productos).toHaveLength(1);
    expect(productos[0].nombre).toBe('Espresso Mediano Colombia');
    expect(productos[0].precio).toBe(7360);
  });

  it('CA-2: el precio de todos los productos coincide con calcularPrecio() y con la tabla de la consigna', async () => {
    const resultado = await ejecutar(QUERY_COMPLETA);

    expect(resultado.errors).toBeUndefined();
    const productos = productosDe(resultado.data);
    const filas = await listar({});
    expect(productos).toHaveLength(filas.length);
    for (const fila of filas) {
      const recibido = productos.find((p) => p.id === String(fila.id));
      expect(recibido?.precio).toBe(calcularPrecio(fila));
    }

    const porNombre = new Map(productos.map((p) => [p.nombre, p.precio]));
    expect(porNombre.get('Espresso Pocillo Brasil')).toBe(5020);
    expect(porNombre.get('Espresso Taza grande Etiopía')).toBe(11140);
    expect(porNombre.get('Filtrado Pocillo Brasil')).toBe(4040);
    expect(porNombre.get('Muffin de chocolate')).toBe(2500);
    expect(porNombre.get('Porción de torta selva negra')).toBe(4200);
  });

  it('CA-3: variedad devuelve nombre y descripcion del dominio para cafes', async () => {
    const resultado = await ejecutar(QUERY_COMPLETA, { filtro: { tipo: 'FILTRADO' } });

    expect(resultado.errors).toBeUndefined();
    const cafes = productosDe(resultado.data);
    expect(cafes).toHaveLength(9);
    const colombia = cafes.find((p) => p.nombre === 'Filtrado Mediano Colombia');
    expect(colombia?.variedad).toEqual({ nombre: 'Colombia', descripcion: NOTAS_ORIGEN.Colombia });
    const etiopia = cafes.find((p) => p.nombre === 'Filtrado Pocillo Etiopía');
    expect(etiopia?.variedad).toEqual({ nombre: 'Etiopía', descripcion: NOTAS_ORIGEN['Etiopía'] });
    expect(cafes.every((p) => p.variedad !== null)).toBe(true);
  });

  it('CA-4: variedad, tamanio y gramosCafe son null en pasteleria', async () => {
    const resultado = await ejecutar(QUERY_COMPLETA, { filtro: { tipo: 'PASTELERIA' } });

    expect(resultado.errors).toBeUndefined();
    const postres = productosDe(resultado.data);
    expect(postres).toHaveLength(2);
    for (const postre of postres) {
      expect(postre.variedad).toBeNull();
      expect(postre.tamanio).toBeNull();
      expect(postre.gramosCafe).toBeNull();
    }
  });

  it('CA-5: tamanio y gramosCafe devuelven los datos del cafe', async () => {
    const resultado = await ejecutar(QUERY_COMPLETA, {
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: 'mediano' },
    });

    expect(resultado.errors).toBeUndefined();
    const [mediano] = productosDe(resultado.data);
    expect(mediano.tamanio).toBe('Mediano');
    expect(mediano.gramosCafe).toBe(27);
  });

  it('CA-6: tipo devuelve el enum GraphQL para espresso, filtrado y pasteleria', async () => {
    for (const tipo of ['EXPRESO', 'FILTRADO', 'PASTELERIA'] as const) {
      const resultado = await ejecutar(QUERY_COMPLETA, { filtro: { tipo } });
      expect(resultado.errors).toBeUndefined();
      const productos = productosDe(resultado.data);
      expect(productos.length).toBeGreaterThan(0);
      expect(productos.every((p) => p.tipo === tipo)).toBe(true);
    }
  });

  it('CA-7: una consulta sin variedad, tamanio ni gramosCafe no invoca esos resolvers', async () => {
    const espiaVariedad = vi.spyOn(catalogoService, 'obtenerVariedad');

    const menu = await ejecutar(QUERY_MENU);

    expect(menu.errors).toBeUndefined();
    expect(espiaVariedad).not.toHaveBeenCalled();
    if (!esObjeto(menu.data) || !Array.isArray(menu.data.productos)) {
      throw new Error('La respuesta no contiene productos.');
    }
    const filas: unknown[] = menu.data.productos;
    expect(filas.length).toBeGreaterThan(0);
    for (const fila of filas) {
      expect(esObjeto(fila) ? Object.keys(fila).sort() : []).toEqual(['nombre', 'precio']);
    }

    const completo = await ejecutar(QUERY_COMPLETA);
    expect(completo.errors).toBeUndefined();
    expect(espiaVariedad).toHaveBeenCalled();
  });
});
