import * as db from '../db';
import { calcularPrecio } from '../catalogo';
import type { EstadoPedido } from '../graphql/generated/types';
import {
  MAX_LIMITE_LISTADO,
  MENSAJE_LIMITE_LISTADO,
  MIN_LIMITE_LISTADO,
} from '../graphql/seguridad';
import { obtenerActivo } from './catalogo.service';
import type {
  EstadoPedidoDominio,
  Mesa,
  Pedido,
  PedidoConItems,
  PedidoItem,
  Producto,
} from '../tipos';
import { esEnteroEnRango, esTextoValido, esIdValido, ErrorValidacion } from '../validacion';

export const MAX_ID_POSTGRES = 2147483647;
export const MIN_ITEMS_PEDIDO = 1;
export const MAX_ITEMS_PEDIDO = 20;
export const MIN_CANTIDAD_ITEM = 1;
export const MAX_CANTIDAD_ITEM = 20;

export const MENSAJE_MESA_ID_INVALIDO =
  'El identificador de la mesa debe ser un entero positivo.';
export const MENSAJE_ITEMS_CANTIDAD_LISTA =
  'El pedido debe incluir entre 1 y 20 ítems.';
export const MENSAJE_PRODUCTO_ID_INVALIDO =
  'El identificador del producto no es válido.';
export const MENSAJE_CANTIDAD_ITEM_INVALIDA =
  'La cantidad de cada ítem debe ser un entero entre 1 y 20.';
export const MENSAJE_MESA_NO_ENCONTRADA = 'La mesa indicada no existe.';
export const MENSAJE_PEDIDO_ID_INVALIDO =
  'El identificador del pedido no es válido.';
export const MENSAJE_PRODUCTO_NO_DISPONIBLE =
  'Uno de los productos indicados no existe o no está disponible.';
export const MENSAJE_ESTADO_PEDIDO_INVALIDO =
  'El estado del pedido indicado no es válido.';
export const MENSAJE_PEDIDO_NO_ENCONTRADO = 'El pedido solicitado no existe.';
export const MENSAJE_TRANSICION_INVALIDA =
  'La transición de estado solicitada no está permitida.';
export const MENSAJE_CONFLICTO_CONCURRENCIA =
  'El estado del pedido cambió antes de aplicar la actualización.';

/** Filtro opcional para la consulta GraphQL `Query.pedidos` y `Mesa.pedidos`. */
export interface FiltroPedidosGraphQL {
  readonly mesaId?: number | null;
  readonly estado?: EstadoPedido | null;
  readonly limit?: number | null;
}

/** Entrada tipada para la mutación GraphQL `crearPedido`. */
export interface EntradaPedidoGraphQL {
  readonly mesaId: number | null;
  readonly items: readonly ItemPedido[];
}

/** Un renglón del pedido, tal como llega en el cuerpo de la petición. */
export interface ItemPedido {
  productoId: number;
  cantidad: number;
}

/** Pedido nuevo, tal como llega en el cuerpo de la petición. */
export interface NuevoPedido {
  mesa: string;
  cliente: string;
  items: ItemPedido[];
}
const MAX_ITEMS = 30;
const MAX_CANTIDAD = 100;
const MAX_MESA = 30;
const MAX_CLIENTE = 100;

const ESTADOS_PERMITIDOS = [
  'abierto',
  'preparando',
  'listo',
  'entregado',
] as const;

/** Id tal como llega en la URL (texto) o ya convertido. */
type Id = number | string;

/**
 * Servicio de pedidos.
 *
 * -----------------------------------------------------------------------------
 * FALLA — Validación de entrada débil o insuficiente (OWASP A04:2021)
 * -----------------------------------------------------------------------------
 * No se valida nada de lo que llega en el cuerpo de la petición:
 *  - `cantidad` puede ser negativa (el total del pedido queda negativo),
 *    cero, un número decimal o un texto.
 *  - No hay un máximo de items ni de cantidad (DoS / facturas absurdas).
 *  - `mesa` y `cliente` no se validan ni se acotan en longitud.
 *  - Si el productoId no existe, la excepción sube y se filtra el stack.
 *
 * La corrección es validar TIPO (entero), RANGO (1..N), LONGITUD y FORMATO
 * de cada campo en el servidor, usando listas blancas.
 * -----------------------------------------------------------------------------
 */

/**
 * Crea un pedido a partir de una lista de items { productoId, cantidad }.
 * Total = suma de calcularPrecio(producto) x cantidad
 */
export async function crear({
  mesa,
  cliente,
  items,
}: NuevoPedido): Promise<PedidoConItems | null> {

  // Validar mesa y cliente
  if (!esTextoValido(mesa, 1, MAX_MESA)) {
    throw new ErrorValidacion('Mesa inválida.');
  }

  if (!esTextoValido(cliente, 1, MAX_CLIENTE)) {
    throw new ErrorValidacion('Cliente inválido.');
  }

  // Validar que items sea un arreglo no vacío y dentro del límite
  if (
    !Array.isArray(items) ||
    items.length === 0 ||
    items.length > MAX_ITEMS
  ) {
    throw new ErrorValidacion('La lista de productos es inválida.');
  }

  const filas: {
    productoId: number;
    cantidad: number;
    precioUnitario: number;
  }[] = [];

  // Validar cada producto antes de calcular el total
  for (const item of items) {

    // Validar ID del producto
    if (!item || !esIdValido(item.productoId)) {
      throw new ErrorValidacion('ID de producto inválido.');
    }

    // Validar cantidad: entero positivo dentro del rango permitido
    if (!esEnteroEnRango(item.cantidad, 1, MAX_CANTIDAD)) {
      throw new ErrorValidacion('Cantidad inválida.');
    }

    // Buscar el producto en la base de datos
    const producto = await buscarProducto(item.productoId);

    if (!producto) {
      throw new ErrorValidacion('Producto no encontrado.');
    }

    // Calcular precio unitario
    const precioUnitario = calcularPrecio(producto);

    filas.push({
      productoId: producto.id,
      cantidad: item.cantidad,
      precioUnitario,
    });
  }

  // Calcular el total del pedido
  const total = filas.reduce(
    (acc, f) => acc + f.precioUnitario * f.cantidad,
    0
  );

  // Guardar el pedido
  const { rows } = await db.query<Pedido>(
    `INSERT INTO pedidos (mesa, cliente, estado, total)
     VALUES ($1, $2, 'abierto', $3)
     RETURNING *`,
    [mesa, cliente, total]
  );

  const pedido = rows[0];

  // Guardar los items del pedido
  for (const fila of filas) {
    await db.query(
      `INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario)
       VALUES ($1, $2, $3, $4)`,
      [
        pedido.id,
        fila.productoId,
        fila.cantidad,
        fila.precioUnitario,
      ]
    );
  }

  // Devolver el pedido con sus items
  return obtenerConItems(pedido.id);
}


/** Busca un producto por id (helper interno). */
async function buscarProducto(productoId: number): Promise<Producto | undefined> {
  const { rows } = await db.query<Producto>(
    'SELECT * FROM productos WHERE id = $1',
    [productoId]
  );

  return rows[0];
}

/** Lista pedidos (con filtro opcional por mesa). */
export async function listar(mesa?: string): Promise<Pedido[]> {
  let sql = 'SELECT * FROM pedidos';
  const params: string[] = [];

  if (mesa) {
    sql += ' WHERE mesa = $1';
    params.push(mesa);
  }

  sql += ' ORDER BY id DESC';

  const { rows } = await db.query<Pedido>(sql, params);
  return rows;
}

/** Devuelve un pedido con sus items. */
export async function obtenerConItems(id: Id): Promise<PedidoConItems | null> {
  const { rows: pedidos } = await db.query<Pedido>(
    'SELECT * FROM pedidos WHERE id = $1',
    [id]
  );
  const pedido = pedidos[0];
  if (!pedido) return null;

  const { rows: items } = await db.query<PedidoItem>(
    `SELECT pi.*, pr.nombre AS producto_nombre
       FROM pedido_items pi
       JOIN productos pr ON pr.id = pi.producto_id
      WHERE pi.pedido_id = $1`,
    [id]
  );

  return { ...pedido, items };
}

/** Cambia el estado de un pedido. */
export async function cambiarEstado(
  id: Id,
  estado: string
): Promise<Pedido | null> {
  // Validar el estado contra una lista blanca
  if (
    !ESTADOS_PERMITIDOS.some(
      (permitido) => permitido === estado
    )
  ) {
    throw new ErrorValidacion('Estado de pedido inválido.');
  }

  const { rows } = await db.query<Pedido>(
    'UPDATE pedidos SET estado = $1 WHERE id = $2 RETURNING *',
    [estado, id]
  );

  return rows[0] || null;
}

function esEnteroPostgresPositivo(valor: unknown): valor is number {
  return (
    typeof valor === 'number' &&
    Number.isInteger(valor) &&
    valor >= 1 &&
    valor <= MAX_ID_POSTGRES
  );
}

/** Obtiene una mesa por su identificador. */
export async function obtenerMesaPorId(id: number): Promise<Mesa | null> {
  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas WHERE id = $1',
    [id]
  );
  return rows[0] ?? null;
}

/** Obtiene un pedido por su identificador o `null` si no existe. */
export async function obtenerPedidoPorId(id: number): Promise<Pedido | null> {
  if (!esEnteroPostgresPositivo(id)) {
    throw new ErrorValidacion(MENSAJE_PEDIDO_ID_INVALIDO);
  }
  const { rows } = await db.query<Pedido>(
    'SELECT * FROM pedidos WHERE id = $1',
    [id]
  );
  return rows[0] ?? null;
}

/** Obtiene los ítems de un pedido en orden de creación. */
export async function obtenerItemsPorPedido(pedidoId: number): Promise<PedidoItem[]> {
  const { rows } = await db.query<PedidoItem>(
    `SELECT pi.*, pr.nombre AS producto_nombre
       FROM pedido_items pi
       JOIN productos pr ON pr.id = pi.producto_id
      WHERE pi.pedido_id = $1
      ORDER BY pi.id ASC`,
    [pedidoId]
  );
  return rows;
}

/** Obtiene múltiples mesas por id en una sola consulta parametrizada. */
export async function obtenerMesasPorIds(
  ids: readonly number[]
): Promise<Mesa[]> {
  const unicos = Array.from(new Set(ids));
  if (unicos.length === 0) return [];

  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas WHERE id = ANY($1)',
    [unicos]
  );
  return rows;
}

/** Obtiene todos los ítems de múltiples pedidos en una sola consulta parametrizada. */
export async function obtenerItemsPorPedidoIds(
  pedidoIds: readonly number[]
): Promise<PedidoItem[]> {
  const unicos = Array.from(new Set(pedidoIds));
  if (unicos.length === 0) return [];

  const { rows } = await db.query<PedidoItem>(
    `SELECT pi.*, pr.nombre AS producto_nombre
       FROM pedido_items pi
       JOIN productos pr ON pr.id = pi.producto_id
      WHERE pi.pedido_id = ANY($1)
      ORDER BY pi.id ASC`,
    [unicos]
  );
  return rows;
}

/** Obtiene los pedidos asociados a múltiples mesas en orden FIFO (preparado para `Mesa.pedidos` en 018). */
export async function obtenerPedidosPorMesaIds(
  mesaIds: readonly number[]
): Promise<Pedido[]> {
  const unicos = Array.from(new Set(mesaIds));
  if (unicos.length === 0) return [];

  const { rows } = await db.query<Pedido>(
    `SELECT *
       FROM pedidos
      WHERE mesa_id = ANY($1)
      ORDER BY creado_en ASC, id ASC`,
    [unicos]
  );
  return rows;
}

/**
 * Crea un pedido desde GraphQL en estado `pendiente`, validando mesa (si se
 * informa) y existencia/actividad de todos los productos antes de escribir,
 * calculando precios exclusivamente mediante `calcularPrecio()`.
 */
export async function crearPedido(entrada: EntradaPedidoGraphQL): Promise<Pedido> {
  if (
    !Array.isArray(entrada.items) ||
    entrada.items.length < MIN_ITEMS_PEDIDO ||
    entrada.items.length > MAX_ITEMS_PEDIDO
  ) {
    throw new ErrorValidacion(MENSAJE_ITEMS_CANTIDAD_LISTA);
  }

  for (const item of entrada.items) {
    if (!item || !esEnteroPostgresPositivo(item.productoId)) {
      throw new ErrorValidacion(MENSAJE_PRODUCTO_ID_INVALIDO);
    }
    if (!esEnteroEnRango(item.cantidad, MIN_CANTIDAD_ITEM, MAX_CANTIDAD_ITEM)) {
      throw new ErrorValidacion(MENSAJE_CANTIDAD_ITEM_INVALIDA);
    }
  }

  let mesa: Mesa | null = null;
  if (entrada.mesaId !== null) {
    if (!esEnteroPostgresPositivo(entrada.mesaId)) {
      throw new ErrorValidacion(MENSAJE_MESA_ID_INVALIDO);
    }
    mesa = await obtenerMesaPorId(entrada.mesaId);
    if (!mesa) {
      throw new ErrorValidacion(MENSAJE_MESA_NO_ENCONTRADA);
    }
  }

  const filas: {
    readonly productoId: number;
    readonly cantidad: number;
    readonly precioUnitario: number;
  }[] = [];

  for (const item of entrada.items) {
    // obtenerActivo() filtra activo = true y calcula el precio exclusivamente vía calcularPrecio().
    const producto = await obtenerActivo(item.productoId);
    if (!producto) {
      throw new ErrorValidacion(MENSAJE_PRODUCTO_NO_DISPONIBLE);
    }
    filas.push({
      productoId: producto.id,
      cantidad: item.cantidad,
      precioUnitario: producto.precio,
    });
  }

  const total = filas.reduce(
    (acc, fila) => acc + fila.precioUnitario * fila.cantidad,
    0
  );

  const { rows } = await db.query<Pedido>(
    `INSERT INTO pedidos (mesa, mesa_id, cliente, estado, total)
     VALUES ($1, $2, NULL, 'pendiente', $3)
     RETURNING *`,
    [mesa ? String(mesa.numero) : null, mesa ? mesa.id : null, total]
  );

  const pedido = rows[0];

  for (const fila of filas) {
    await db.query(
      `INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario)
       VALUES ($1, $2, $3, $4)`,
      [pedido.id, fila.productoId, fila.cantidad, fila.precioUnitario]
    );
  }

  return pedido;
}

const ESTADO_DOMINIO_A_GRAPHQL: Readonly<Record<string, EstadoPedido>> = {
  pendiente: 'PENDIENTE',
  abierto: 'PENDIENTE',
  en_preparacion: 'EN_PREPARACION',
  preparando: 'EN_PREPARACION',
  listo: 'LISTO',
  entregado: 'ENTREGADO',
  cancelado: 'CANCELADO',
};

const ESTADO_GRAPHQL_A_DOMINIO: Readonly<Record<EstadoPedido, EstadoPedidoDominio>> = {
  PENDIENTE: 'pendiente',
  EN_PREPARACION: 'en_preparacion',
  LISTO: 'listo',
  ENTREGADO: 'entregado',
  CANCELADO: 'cancelado',
};

export const FORMAS_DB_POR_ESTADO: Readonly<Record<EstadoPedido, readonly string[]>> = {
  PENDIENTE: ['pendiente', 'abierto'],
  EN_PREPARACION: ['en_preparacion', 'preparando'],
  LISTO: ['listo'],
  ENTREGADO: ['entregado'],
  CANCELADO: ['cancelado'],
};

export const TRANSICIONES_VALIDAS: Readonly<
  Record<EstadoPedido, readonly EstadoPedido[]>
> = {
  PENDIENTE: ['EN_PREPARACION', 'CANCELADO'],
  EN_PREPARACION: ['LISTO'],
  LISTO: ['ENTREGADO'],
  ENTREGADO: [],
  CANCELADO: [],
};

/** Traduce el valor persistido en `pedidos.estado` al enum `EstadoPedido`. */
export function estadoDominioAGraphQL(estado: string): EstadoPedido {
  const clave = estado.toLowerCase();
  if (Object.hasOwn(ESTADO_DOMINIO_A_GRAPHQL, clave)) {
    return ESTADO_DOMINIO_A_GRAPHQL[clave];
  }
  throw new Error('Estado de pedido desconocido en la base de datos.');
}

/** Indica si la transición de `actual` a `destino` pertenece a la máquina de estados. */
export function esTransicionValida(
  actual: EstadoPedido,
  destino: EstadoPedido
): boolean {
  return TRANSICIONES_VALIDAS[actual].includes(destino);
}

/** Valida una transición de estado pura sin acceso a base de datos. */
export function validarTransicionEstado(
  actual: EstadoPedido,
  destino: EstadoPedido
): void {
  if (!esTransicionValida(actual, destino)) {
    throw new ErrorValidacion(MENSAJE_TRANSICION_INVALIDA);
  }
}

/**
 * Lista pedidos para la cola de la barra en orden FIFO (`creado_en ASC, id ASC`),
 * con filtrado opcional parametrizado por `mesaId`, `estado` y `limit`.
 */
export async function listarPedidos(
  filtro: FiltroPedidosGraphQL = {}
): Promise<Pedido[]> {
  const condiciones: string[] = [];
  const params: (number | string)[] = [];

  if (filtro.mesaId !== undefined && filtro.mesaId !== null) {
    if (!esEnteroPostgresPositivo(filtro.mesaId)) {
      throw new ErrorValidacion(MENSAJE_MESA_ID_INVALIDO);
    }
    params.push(filtro.mesaId);
    condiciones.push(`mesa_id = $${params.length}`);
  }

  if (filtro.estado !== undefined && filtro.estado !== null) {
    if (!Object.hasOwn(FORMAS_DB_POR_ESTADO, filtro.estado)) {
      throw new ErrorValidacion(MENSAJE_ESTADO_PEDIDO_INVALIDO);
    }
    const formas = FORMAS_DB_POR_ESTADO[filtro.estado];
    if (formas.length === 1) {
      params.push(formas[0]);
      condiciones.push(`LOWER(estado) = $${params.length}`);
    } else {
      const placeholders: string[] = [];
      for (const forma of formas) {
        params.push(forma);
        placeholders.push(`$${params.length}`);
      }
      condiciones.push(`LOWER(estado) IN (${placeholders.join(', ')})`);
    }
  }

  if (filtro.limit !== undefined && filtro.limit !== null) {
    if (!esEnteroEnRango(filtro.limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)) {
      throw new ErrorValidacion(MENSAJE_LIMITE_LISTADO);
    }
  }

  let sql =
    condiciones.length > 0
      ? `SELECT * FROM pedidos WHERE ${condiciones.join(' AND ')} ORDER BY creado_en ASC, id ASC`
      : 'SELECT * FROM pedidos ORDER BY creado_en ASC, id ASC';

  if (filtro.limit !== undefined && filtro.limit !== null) {
    params.push(filtro.limit);
    sql += ` LIMIT $${params.length}`;
  }

  const { rows } = await db.query<Pedido>(sql, params);
  return rows;
}

/**
 * Cambia el estado de un pedido validando la máquina de estados y aplicando
 * actualización optimista condicionada al estado leído para evitar carreras.
 */
export async function cambiarEstadoPedido(
  id: number,
  estadoDestino: EstadoPedido
): Promise<Pedido | null> {
  if (!esEnteroPostgresPositivo(id)) {
    throw new ErrorValidacion(MENSAJE_PEDIDO_ID_INVALIDO);
  }
  if (!Object.hasOwn(ESTADO_GRAPHQL_A_DOMINIO, estadoDestino)) {
    throw new ErrorValidacion(MENSAJE_ESTADO_PEDIDO_INVALIDO);
  }

  const pedidoActual = await obtenerPedidoPorId(id);
  if (!pedidoActual) {
    return null;
  }

  const estadoActualEnum = estadoDominioAGraphQL(pedidoActual.estado);
  validarTransicionEstado(estadoActualEnum, estadoDestino);

  const estadoCanonico = ESTADO_GRAPHQL_A_DOMINIO[estadoDestino];
  const { rows } = await db.query<Pedido>(
    `UPDATE pedidos
        SET estado = $1
      WHERE id = $2
        AND estado = $3
     RETURNING *`,
    [estadoCanonico, id, pedidoActual.estado]
  );

  if (rows[0]) {
    return rows[0];
  }

  const existente = await obtenerPedidoPorId(id);
  if (!existente) {
    return null;
  }
  throw new ErrorValidacion(MENSAJE_CONFLICTO_CONCURRENCIA);
}