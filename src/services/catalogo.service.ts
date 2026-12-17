import * as db from '../db';
import { NOTAS_ORIGEN, calcularPrecio } from '../catalogo';
import {
  MAX_LIMITE_LISTADO,
  MENSAJE_LIMITE_LISTADO,
  MIN_LIMITE_LISTADO,
} from '../graphql/seguridad';
import type { DatosProducto, Producto, ProductoConPrecio } from '../tipos';
import { ErrorValidacion, esEnteroEnRango } from '../validacion';

/** Filtros del menú para consultas de catálogo. */
export interface FiltrosCatalogo {
  tipo?: string;
  /** GraphQL: igualdad exacta sobre `variedad`. */
  origen?: string;
  /** GraphQL: búsqueda literal (sin distinguir mayúsculas) en nombre y descripción. */
  texto?: string;
  /** GraphQL: tope sobre el precio calculado por `calcularPrecio()`. */
  precioMax?: number;
  /** GraphQL: cantidad máxima de resultados tras aplicar filtros (`1..100`). */
  limit?: number;
}

/** Datos de entrada para crear un producto. */
export type DatosProductoEntrada = Partial<DatosProducto> & { activo?: boolean };

/**
 * Servicio de catálogo.
 *
 * Consultas parametrizadas con $1, $2, ... para prevenir inyección SQL.
 */

/** Lista productos activos aplicando los filtros del menú. */
export async function listar(
    filtros: FiltrosCatalogo = {}
  ): Promise<ProductoConPrecio[]> {
    const { tipo, origen, texto, precioMax, limit } = filtros;

    if (limit !== undefined && !esEnteroEnRango(limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)) {
      throw new ErrorValidacion(MENSAJE_LIMITE_LISTADO);
    }

    let sql = 'SELECT * FROM productos WHERE activo = true';
    const params: string[] = [];

    if (tipo) {
      params.push(tipo);
      sql += ` AND tipo = $${params.length}`;
    }

    if (origen !== undefined) {
      params.push(origen);
      sql += ` AND variedad = $${params.length}`;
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

/** Elimina (desactiva) un producto. */
export async function eliminar(id: number | string): Promise<Producto | null> {
  const { rows } = await db.query<Producto>(
    'UPDATE productos SET activo = false WHERE id = $1 RETURNING *',
    [id]
  );
  return rows[0] || null;
}
