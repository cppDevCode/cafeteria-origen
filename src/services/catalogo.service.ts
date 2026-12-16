import * as db from '../db';
import { NOTAS_ORIGEN, calcularPrecio } from '../catalogo';
import {
  MAX_LIMITE_LISTADO,
  MENSAJE_LIMITE_LISTADO,
  MIN_LIMITE_LISTADO,
} from '../graphql/seguridad';
import type { DatosProducto, Producto, ProductoConPrecio } from '../tipos';
import { ErrorValidacion, esEnteroEnRango } from '../validacion';

/** Filtros del menú, tal como llegan en la query string. */
export interface FiltrosCatalogo {
  tipo?: string;
  variedad?: string;
  q?: string;
  /** GraphQL: igualdad exacta sobre `variedad`. */
  origen?: string;
  /** GraphQL: búsqueda literal (sin distinguir mayúsculas) en nombre y descripción. */
  texto?: string;
  /** GraphQL: tope sobre el precio calculado por `calcularPrecio()`. */
  precioMax?: number;
  /** GraphQL: cantidad máxima de resultados tras aplicar filtros (`1..100`). */
  limit?: number;
}

/** Datos que manda el panel de administración al crear o editar. */
export type DatosProductoEntrada = Partial<DatosProducto> & { activo?: boolean };

/** Id tal como llega en la URL (texto) o ya convertido. */
type Id = number | string;

/**
 * Servicio de catálogo.
 *
 * -----------------------------------------------------------------------------
 * FALLA — Inyección SQL (OWASP A03:2021)
 * -----------------------------------------------------------------------------
 * Los filtros del catálogo (tipo, variedad, búsqueda) se concatenan en el
 * texto SQL. Un valor con comillas rompe la consulta y permite modificar su
 * lógica: ampliar el conjunto de resultados, leer otras tablas mediante UNION
 * o incluso borrar datos.
 *
 * Corrección: consultas parametrizadas con $1, $2, ... y listas blancas
 * (validar que `tipo` sea uno de los valores conocidos antes de usarlo).
 * -----------------------------------------------------------------------------
 */

/** Lista productos activos aplicando los filtros del menú (REST y GraphQL). */
export async function listar(
    filtros: FiltrosCatalogo = {}
  ): Promise<ProductoConPrecio[]> {
    const { tipo, variedad, q, origen, texto, precioMax, limit } = filtros;

    if (limit !== undefined && !esEnteroEnRango(limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)) {
      throw new ErrorValidacion(MENSAJE_LIMITE_LISTADO);
    }

    let sql = 'SELECT * FROM productos WHERE activo = true';
    const params: string[] = [];

    if (tipo) {
      params.push(tipo);
      sql += ` AND tipo = $${params.length}`;
    }

    if (variedad) {
      params.push(variedad);
      sql += ` AND variedad = $${params.length}`;
    }

    if (origen !== undefined) {
      params.push(origen);
      sql += ` AND variedad = $${params.length}`;
    }

    if (q) {
      params.push(`%${q}%`);
      sql += ` AND (nombre ILIKE $${params.length} OR descripcion ILIKE $${params.length})`;
    }

    if (texto !== undefined) {
      params.push(`%${texto}%`);
      sql += ` AND (nombre ILIKE $${params.length} OR descripcion ILIKE $${params.length})`;
    }

    sql += ' ORDER BY tipo, variedad NULLS FIRST, id';

    const { rows } = await db.query<Producto>(sql, params);

    const filtrados = rows
      .filter((p) => texto === undefined || contieneLiteral(p, texto))
      .map((p) => ({ ...p, precio: calcularPrecio(p) }))
      .filter((p) => typeof precioMax !== 'number' || p.precio <= precioMax);

    return limit !== undefined ? filtrados.slice(0, limit) : filtrados;
}

/**
 * El patrón ILIKE amplía la búsqueda si el usuario escribe `%` o `_`; este
 * refinamiento exige coincidencia literal sin depender de `ESCAPE`, que
 * pg-mem no soporta, para que el comportamiento sea idéntico en test y en
 * PostgreSQL real.
 */
function contieneLiteral(producto: Producto, texto: string): boolean {
  const aguja = texto.toLowerCase();
  return (
    producto.nombre.toLowerCase().includes(aguja) ||
    (producto.descripcion ?? '').toLowerCase().includes(aguja)
  );
}

export interface VariedadProducto {
  readonly nombre: string;
  readonly descripcion: string;
}

function esVariedadConocida(valor: string): valor is keyof typeof NOTAS_ORIGEN {
  return Object.hasOwn(NOTAS_ORIGEN, valor);
}

/**
 * Origen del café con sus notas de cata del dominio. Devuelve `null` si el
 * producto no tiene origen o si el dato de la base no es un origen conocido,
 * para no convertir una inconsistencia de datos en un error interno.
 */
export function obtenerVariedad(variedad: string | null): VariedadProducto | null {
  if (variedad === null || !esVariedadConocida(variedad)) return null;
  return { nombre: variedad, descripcion: NOTAS_ORIGEN[variedad] };
}

/** Obtiene un producto activo por id (catálogo público de GraphQL). */
export async function obtenerActivo(id: number): Promise<ProductoConPrecio | null> {
  const { rows } = await db.query<Producto>(
    'SELECT * FROM productos WHERE id = $1 AND activo = true',
    [id]
  );

  if (!rows[0]) return null;

  return { ...rows[0], precio: calcularPrecio(rows[0]) };
}
/** Obtiene un producto por id. */
export async function obtener(
    id: Id
  ): Promise<ProductoConPrecio | null> {
    const { rows } = await db.query<Producto>(
      'SELECT * FROM productos WHERE id = $1',
      [id]
    );

    if (!rows[0]) return null;

    return {
      ...rows[0],
      precio: calcularPrecio(rows[0]),
    };
}

/** Obtiene múltiples productos por id en una sola consulta parametrizada (incluye inactivos para pedidos históricos). */
export async function obtenerProductosPorIds(
  ids: readonly number[]
): Promise<ProductoConPrecio[]> {
  const unicos = Array.from(new Set(ids));
  if (unicos.length === 0) return [];

  const { rows } = await db.query<Producto>(
    'SELECT * FROM productos WHERE id = ANY($1)',
    [unicos]
  );

  return rows.map((fila) => ({ ...fila, precio: calcularPrecio(fila) }));
}

/** Crea un producto nuevo. */
export async function crear(datos: DatosProductoEntrada): Promise<Producto> {
  const { rows } = await db.query<Producto>(
    `INSERT INTO productos (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      datos.nombre,
      datos.tipo,
      datos.variedad || null,
      datos.tamano || null,
      datos.gramos ?? null,
      datos.precio_base ?? 0,
      datos.precio_por_gramo ?? 0,
      datos.descripcion || '',
    ]
  );
  return rows[0];
}

/** Actualiza un producto. */
export async function actualizar(id: Id, datos: DatosProductoEntrada): Promise<Producto | null> {
  const { rows } = await db.query<Producto>(
    `UPDATE productos
        SET nombre = $1, tipo = $2, variedad = $3, tamano = $4, gramos = $5,
            precio_base = $6, precio_por_gramo = $7, descripcion = $8, activo = $9
      WHERE id = $10
      RETURNING *`,
    [
      datos.nombre,
      datos.tipo,
      datos.variedad || null,
      datos.tamano || null,
      datos.gramos ?? null,
      datos.precio_base ?? 0,
      datos.precio_por_gramo ?? 0,
      datos.descripcion || '',
      datos.activo !== false,
      id,
    ]
  );
  return rows[0] || null;
}

/** Elimina (desactiva) un producto. */
export async function eliminar(id: Id): Promise<Producto | null> {
  const { rows } = await db.query<Producto>(
    'UPDATE productos SET activo = false WHERE id = $1 RETURNING *',
    [id]
  );
  return rows[0] || null;
}

/** Lista las variedades disponibles en el catálogo. */
export async function variedades(): Promise<string[]> {
  const { rows } = await db.query<{ variedad: string }>(
    "SELECT DISTINCT variedad FROM productos WHERE variedad IS NOT NULL ORDER BY variedad"
  );
  return rows.map((r) => r.variedad);
}
