import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { calcularPrecio } from '../../src/catalogo';
import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import {
  aProductoGraphQL,
  esquemaFiltroProductos,
  esquemaIdProducto,
  tipoDominioAGraphQL,
  tipoGraphQLADominio,
} from '../../src/graphql/resolvers/producto.resolvers';
import { inicializarBase } from '../../src/inicializar';
import { listar, obtenerActivo } from '../../src/services/catalogo.service';
import type { ProductoConPrecio } from '../../src/tipos';

const NOMBRE_INACTIVO = 'Espresso Mediano Colombia Inactivo 008';

async function insertarProductoInactivo(): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion, activo)
     VALUES ($1, 'espresso', 'Colombia', 'Mediano', 27, 2500, 180, 'Producto inactivo de prueba 008', false)
     RETURNING id`,
    [NOMBRE_INACTIVO]
  );
  return rows[0].id;
}

function mensajeDeRechazo(accion: () => unknown): string {
  try {
    accion();
  } catch (err) {
    return err instanceof Error ? err.message : '';
  }
  throw new Error('Se esperaba que la validacion rechazara la entrada.');
}

describe('008 — Nivel Unitario: catalogo.service, esquemas zod y mapeador de producto', () => {
  beforeAll(async () => {
    await inicializarBase();
  });

  afterEach(async () => {
    await db.query('DELETE FROM productos WHERE nombre = $1', [NOMBRE_INACTIVO]);
  });

  it('CA-1: listar combina tipo, origen, texto y precioMax y devuelve solo activos', async () => {
    await insertarProductoInactivo();

    const resultado = await listar({
      tipo: 'espresso',
      origen: 'Colombia',
      texto: 'mediano',
      precioMax: 7360,
    });

    expect(resultado.map((p) => p.nombre)).toEqual(['Espresso Mediano Colombia']);

    const sinCupo = await listar({ tipo: 'espresso', origen: 'Colombia', texto: 'mediano', precioMax: 7359 });
    expect(sinCupo).toEqual([]);
  });

  it('CA-1: listar con precioMax 0 aplica el filtro y devuelve lista vacia', async () => {
    const resultado = await listar({ precioMax: 0 });
    expect(resultado).toEqual([]);
  });

  it('CA-2: listar sin filtros devuelve solo activos con precio de calcularPrecio', async () => {
    await insertarProductoInactivo();

    const resultado = await listar({});

    expect(resultado.length).toBe(20);
    expect(resultado.some((p) => p.nombre === NOMBRE_INACTIVO)).toBe(false);
    for (const producto of resultado) {
      expect(producto.precio).toBe(calcularPrecio(producto));
    }
  });

  it('CA-4: listar trata % y _ de texto como literales', async () => {
    expect(await listar({ texto: '%' })).toEqual([]);
    expect(await listar({ texto: '_' })).toEqual([]);
    expect(await listar({ texto: 'Muffin%' })).toEqual([]);
  });

  it('CA-4: listar con inyeccion SQL en texto y origen devuelve vacio y la tabla sigue intacta', async () => {
    const antes = await db.query('SELECT id FROM productos');

    expect(await listar({ texto: "' OR 1=1 --" })).toEqual([]);
    expect(await listar({ origen: "' OR 1=1 --" })).toEqual([]);
    expect(await listar({ texto: "'; DROP TABLE productos; --" })).toEqual([]);

    const despues = await db.query('SELECT id FROM productos');
    expect(despues.rows.length).toBe(antes.rows.length);
  });

  it('CA-6: obtenerActivo devuelve el producto con precio calculado', async () => {
    const [espresso] = await listar({ tipo: 'espresso', origen: 'Colombia', texto: 'mediano' });

    const producto = await obtenerActivo(espresso.id);

    expect(producto).not.toBeNull();
    expect(producto?.nombre).toBe('Espresso Mediano Colombia');
    expect(producto?.precio).toBe(7360);
  });

  it('CA-7: obtenerActivo devuelve null si no existe o esta inactivo', async () => {
    const idInactivo = await insertarProductoInactivo();

    expect(await obtenerActivo(idInactivo)).toBeNull();
    expect(await obtenerActivo(2147483647)).toBeNull();
  });

  it('CA-3: traductor convierte EXPRESO, FILTRADO y PASTELERIA al tipo de dominio y viceversa', () => {
    expect(tipoGraphQLADominio('EXPRESO')).toBe('espresso');
    expect(tipoGraphQLADominio('FILTRADO')).toBe('filtrado');
    expect(tipoGraphQLADominio('PASTELERIA')).toBe('pasteleria');
    expect(tipoDominioAGraphQL('espresso')).toBe('EXPRESO');
    expect(tipoDominioAGraphQL('filtrado')).toBe('FILTRADO');
    expect(tipoDominioAGraphQL('pasteleria')).toBe('PASTELERIA');
  });

  it('CA-5: esquemaFiltroProductos rechaza precioMax negativo o mayor al tope', () => {
    const mensaje = 'El precio máximo debe ser un entero entre 0 y 1000000.';
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { precioMax: -1 }))).toBe(mensaje);
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { precioMax: 1000001 }))).toBe(mensaje);
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { precioMax: 10.5 }))).toBe(mensaje);
  });

  it('CA-5: esquemaFiltroProductos rechaza texto y origen vacios o de mas de 100 caracteres', () => {
    const mensajeTexto = 'El texto de búsqueda debe tener entre 1 y 100 caracteres.';
    const mensajeOrigen = 'El origen debe tener entre 1 y 100 caracteres.';
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { texto: '   ' }))).toBe(mensajeTexto);
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { texto: 'a'.repeat(101) }))).toBe(mensajeTexto);
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { origen: '' }))).toBe(mensajeOrigen);
    expect(mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { origen: 'b'.repeat(101) }))).toBe(mensajeOrigen);
  });

  it('CA-5: esquemaFiltroProductos rechaza tipo fuera del enum con mensaje en castellano', () => {
    const mensaje = mensajeDeRechazo(() => validarConZod(esquemaFiltroProductos, { tipo: 'BEBIDA' }));
    expect(mensaje).toBe('El tipo de producto no es válido.');
    expect(mensaje).not.toContain('BEBIDA');
  });

  it('CA-5: esquemaFiltroProductos acepta precioMax 0 como filtro valido', () => {
    const filtro = validarConZod(esquemaFiltroProductos, { precioMax: 0, tipo: 'EXPRESO' });
    expect(filtro.precioMax).toBe(0);
  });

  it('CA-8: esquemaIdProducto rechaza ids que no son enteros positivos', () => {
    const mensaje = 'El identificador del producto no es válido.';
    for (const invalido of ['abc', '-1', '0', '1.5', '', '1; DROP TABLE productos']) {
      expect(mensajeDeRechazo(() => validarConZod(esquemaIdProducto, invalido))).toBe(mensaje);
    }
  });

  it('CA-8: esquemaIdProducto rechaza ids mayores a 2147483647 con BAD_USER_INPUT', () => {
    const mensaje = 'El identificador del producto no es válido.';
    expect(mensajeDeRechazo(() => validarConZod(esquemaIdProducto, '2147483648'))).toBe(mensaje);
    expect(mensajeDeRechazo(() => validarConZod(esquemaIdProducto, '9999999999'))).toBe(mensaje);
    expect(Number(validarConZod(esquemaIdProducto, '2147483647'))).toBe(2147483647);
  });

  it('CA-6: aProductoGraphQL mapea id, nombre, tipo y precio y deja tamanio, gramosCafe y variedad en null', () => {
    const fila: ProductoConPrecio = {
      id: 7,
      nombre: 'Espresso Mediano Colombia',
      tipo: 'espresso',
      variedad: 'Colombia',
      tamano: 'Mediano',
      gramos: 27,
      precio_base: '2500.00',
      precio_por_gramo: '180.00',
      descripcion: 'Notas de prueba',
      activo: true,
      precio: 7360,
    };

    expect(aProductoGraphQL(fila)).toEqual({
      id: '7',
      nombre: 'Espresso Mediano Colombia',
      tipo: 'EXPRESO',
      precio: 7360,
      tamanio: null,
      gramosCafe: null,
      variedad: null,
    });
  });
});
