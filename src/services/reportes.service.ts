import * as db from '../db';
import type { Numerico, Variedad } from '../tipos';
import { ErrorValidacion } from '../validacion';

const VARIEDADES_PERMITIDAS: readonly Variedad[] = [
  'Brasil',
  'Colombia',
  'Etiopía',
];

export const REGEX_FECHA_YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;
export const OFFSET_ARGENTINA = '-03:00';
export const MENSAJE_FECHA_FORMATO = 'La fecha debe tener formato YYYY-MM-DD.';
export const MENSAJE_FECHA_INEXISTENTE = 'La fecha indicada no existe en el calendario.';
export const MENSAJE_RANGO_FECHAS =
  "La fecha 'desde' no puede ser posterior a la fecha 'hasta'.";

export interface ReporteOrigen {
  origen: string;
  unidades: number;
  facturado: number;
}

export interface Facturacion {
  facturado: Numerico;
  pedidos: Numerico;
}

export interface ProductoMasVendido {
  id: number;
  nombre: string;
  tipo: string;
  unidades: Numerico;
}

export interface VentaPorVariedad {
  variedad: string | null;
  nombre: string;
  unidades: Numerico;
  total: Numerico;
}

/** Verifica formato exacto YYYY-MM-DD y existencia real en el calendario. */
export function esFechaCalendarioValida(fecha: string): boolean {
  if (!REGEX_FECHA_YYYY_MM_DD.test(fecha)) {
    return false;
  }
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const fechaUtc = new Date(Date.UTC(anio, mes - 1, dia));
  return (
    fechaUtc.getUTCFullYear() === anio &&
    fechaUtc.getUTCMonth() === mes - 1 &&
    fechaUtc.getUTCDate() === dia
  );
}

/** Devuelve el instante de inicio del día indicado en hora Argentina (-03:00). */
export function inicioDiaArgentina(fecha: string): Date {
  return new Date(`${fecha}T00:00:00.000${OFFSET_ARGENTINA}`);
}

/** Devuelve el límite superior exclusivo (inicio del día calendario siguiente en -03:00). */
export function finExclusivoDiaArgentina(fecha: string): Date {
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const diaSiguiente = new Date(Date.UTC(anio, mes - 1, dia + 1));
  const anioSig = String(diaSiguiente.getUTCFullYear()).padStart(4, '0');
  const mesSig = String(diaSiguiente.getUTCMonth() + 1).padStart(2, '0');
  const diaSig = String(diaSiguiente.getUTCDate()).padStart(2, '0');
  return new Date(`${anioSig}-${mesSig}-${diaSig}T00:00:00.000${OFFSET_ARGENTINA}`);
}

function validarFechaOpcional(fecha: string | null | undefined): string | undefined {
  if (fecha === null || fecha === undefined) {
    return undefined;
  }
  if (typeof fecha !== 'string' || !REGEX_FECHA_YYYY_MM_DD.test(fecha)) {
    throw new ErrorValidacion(MENSAJE_FECHA_FORMATO);
  }
  if (!esFechaCalendarioValida(fecha)) {
    throw new ErrorValidacion(MENSAJE_FECHA_INEXISTENTE);
  }
  return fecha;
}

/**
 * Agrupa unidades vendidas y monto facturado por origen (`pr.variedad`),
 * excluyendo pastelería (`variedad IS NULL`) y pedidos cancelados, con límites
 * opcionales de fecha inclusivos en zona horaria Argentina (-03:00).
 */
export async function reportePorOrigen(
  desde?: string | null,
  hasta?: string | null
): Promise<ReporteOrigen[]> {
  const fechaDesde = validarFechaOpcional(desde);
  const fechaHasta = validarFechaOpcional(hasta);

  if (fechaDesde && fechaHasta && fechaDesde > fechaHasta) {
    throw new ErrorValidacion(MENSAJE_RANGO_FECHAS);
  }

  const condiciones: string[] = [
    'pr.variedad IS NOT NULL',
    "LOWER(p.estado) <> 'cancelado'",
  ];
  const params: unknown[] = [];

  if (fechaDesde) {
    params.push(inicioDiaArgentina(fechaDesde));
    condiciones.push(`p.creado_en >= $${params.length}`);
  }

  if (fechaHasta) {
    params.push(finExclusivoDiaArgentina(fechaHasta));
    condiciones.push(`p.creado_en < $${params.length}`);
  }

  const sql = `
    SELECT pr.variedad AS origen,
           SUM(pi.cantidad) AS unidades,
           SUM(pi.cantidad * pi.precio_unitario) AS facturado
      FROM pedido_items pi
      JOIN pedidos p ON p.id = pi.pedido_id
      JOIN productos pr ON pr.id = pi.producto_id
     WHERE ${condiciones.join(' AND ')}
     GROUP BY pr.variedad
     ORDER BY pr.variedad ASC`;

  const { rows } = await db.query<{
    origen: string;
    unidades: Numerico;
    facturado: Numerico;
  }>(sql, params);

  return rows.map((fila) => ({
    origen: fila.origen,
    unidades: Number(fila.unidades),
    facturado: Number(fila.facturado),
  }));
}

/**
 * Servicio de reportes.
 *
 * -----------------------------------------------------------------------------
 * FALLA — Inyección SQL (OWASP A03:2021)
 * -----------------------------------------------------------------------------
 * El reporte de ventas por origen concatena el origen recibido en la consulta.
 * Es el punto ideal para observar un UNION: el atacante puede elegir qué
 * columnas devuelve la consulta y terminar leyendo tablas que la app
 * nunca debería exponer (por ejemplo, la tabla de usuarios).
 *
 * Corrección: parametrizar la consulta y validar el origen contra una lista
 * blanca (Brasil / Colombia / Etiopía).
 * -----------------------------------------------------------------------------
 */

/**
 * Facturación total: suma de los totales de todos los pedidos.
 * @deprecated Endpoint REST heredado; se retirará en la rama 020.
 */
export async function facturacion(): Promise<Facturacion> {
  const { rows } = await db.query<Facturacion>(
    'SELECT COALESCE(SUM(total), 0) AS facturado, COUNT(*) AS pedidos FROM pedidos'
  );
  return rows[0];
}

/**
 * Cantidad vendida por producto, agrupada por tipo.
 * @deprecated Endpoint REST heredado; se retirará en la rama 020.
 */
export async function cantidadVendidaPorTipo(): Promise<Record<string, number>> {
  const { rows } = await db.query<{ tipo: string; unidades: Numerico }>(
    `SELECT pr.tipo, SUM(pi.cantidad) AS unidades
       FROM pedido_items pi
       JOIN productos pr ON pr.id = pi.producto_id
      GROUP BY pr.tipo
      ORDER BY unidades DESC`
  );
  const resultado: Record<string, number> = {};
  for (const fila of rows) {
    resultado[fila.tipo] = Number(fila.unidades);
  }
  return resultado;
}

/**
 * Producto más vendido.
 * @deprecated Endpoint REST heredado; se retirará en la rama 020.
 */
export async function masVendido(): Promise<ProductoMasVendido | null> {
  const { rows } = await db.query<ProductoMasVendido>(
    `SELECT pr.id, pr.nombre, pr.tipo, SUM(pi.cantidad) AS unidades
       FROM pedido_items pi
       JOIN productos pr ON pr.id = pi.producto_id
      GROUP BY pr.id, pr.nombre, pr.tipo
      ORDER BY unidades DESC
      LIMIT 1`
  );
  return rows[0] || null;
}

/**
 * Ventas por origen (variedad).
 * @deprecated Reemplazado por `reportePorOrigen`; se retirará en la rama 020.
 */
export async function ventasPorVariedad(
  variedad: string
): Promise<VentaPorVariedad[]> {
  // Validar el origen contra una lista blanca.
  if (!VARIEDADES_PERMITIDAS.some((permitida) => permitida === variedad)) {
    return [];
  }

  // Consulta parametrizada: el origen se envía separado del SQL.
  const sql = `
    SELECT pr.variedad, pr.nombre, SUM(pi.cantidad) AS unidades,
           SUM(pi.cantidad * pi.precio_unitario) AS total
      FROM pedido_items pi
      JOIN productos pr ON pr.id = pi.producto_id
     WHERE pr.variedad = $1
     GROUP BY pr.variedad, pr.nombre`;

  const { rows } = await db.query<VentaPorVariedad>(
    sql,
    [variedad]
  );

  return rows;
}

/**
 * Ticket promedio por pedido.
 * @deprecated Endpoint REST heredado; se retirará en la rama 020.
 */
export async function ticketPromedio(): Promise<{ promedio: Numerico }> {
  const { rows } = await db.query<{ promedio: Numerico }>(
    'SELECT COALESCE(AVG(total), 0) AS promedio FROM pedidos'
  );
  return rows[0];
}
