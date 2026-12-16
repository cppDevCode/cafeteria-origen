import DataLoader from 'dataloader';
import * as catalogoService from '../services/catalogo.service';
import * as pedidosService from '../services/pedidos.service';
import type { Mesa, Pedido, PedidoItem, ProductoConPrecio } from '../tipos';

/**
 * Alinea filas devueltas por una consulta batch 1:1 en el mismo orden y
 * longitud de `ids`, devolviendo `null` cuando una clave no existe.
 */
export function alinearPorId<T extends { readonly id: number }>(
  ids: readonly number[],
  filas: readonly T[]
): (T | null)[] {
  const porId = new Map<number, T>();
  for (const fila of filas) {
    porId.set(fila.id, fila);
  }
  return ids.map((id) => porId.get(id) ?? null);
}

/**
 * Agrupa filas devueltas por una consulta batch 1:N respetando el orden de
 * `claves` y devolviendo `[]` cuando una clave no tiene registros asociados.
 */
export function agruparPorClave<T>(
  claves: readonly number[],
  filas: readonly T[],
  extraerClave: (fila: T) => number | null | undefined
): T[][] {
  const grupos = new Map<number, T[]>();
  for (const fila of filas) {
    const clave = extraerClave(fila);
    if (clave == null) continue;
    const lista = grupos.get(clave);
    if (lista) {
      lista.push(fila);
    } else {
      grupos.set(clave, [fila]);
    }
  }
  return claves.map((clave) => grupos.get(clave) ?? []);
}

/**
 * Conjunto de cargadores `DataLoader` instanciados frescos por petición HTTP.
 * Nunca se comparten entre peticiones distintas para evitar fugas de caché
 * entre sesiones de diferentes usuarios.
 */
export interface LoadersGraphQL {
  readonly creadoEnMs: number;
  readonly productoPorId: DataLoader<number, ProductoConPrecio | null>;
  readonly mesaPorId: DataLoader<number, Mesa | null>;
  readonly itemsPorPedidoId: DataLoader<number, readonly PedidoItem[]>;
  readonly pedidosPorMesaId: DataLoader<number, readonly Pedido[]>;
}

export function crearLoaders(): LoadersGraphQL {
  return {
    creadoEnMs: Date.now(),
    productoPorId: new DataLoader<number, ProductoConPrecio | null>(async (ids) =>
      alinearPorId(ids, await catalogoService.obtenerProductosPorIds(ids))
    ),
    mesaPorId: new DataLoader<number, Mesa | null>(async (ids) =>
      alinearPorId(ids, await pedidosService.obtenerMesasPorIds(ids))
    ),
    itemsPorPedidoId: new DataLoader<number, readonly PedidoItem[]>(async (ids) =>
      agruparPorClave(
        ids,
        await pedidosService.obtenerItemsPorPedidoIds(ids),
        (item) => item.pedido_id
      )
    ),
    pedidosPorMesaId: new DataLoader<number, readonly Pedido[]>(async (ids) =>
      agruparPorClave(
        ids,
        await pedidosService.obtenerPedidosPorMesaIds(ids),
        (pedido) => pedido.mesa_id
      )
    ),
  };
}
