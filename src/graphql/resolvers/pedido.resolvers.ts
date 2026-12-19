import { z } from 'zod';
import {
  MAX_CANTIDAD_ITEM,
  MAX_ID_POSTGRES,
  MAX_ITEMS_PEDIDO,
  MENSAJE_CANTIDAD_ITEM_INVALIDA,
  MENSAJE_ESTADO_PEDIDO_INVALIDO,
  MENSAJE_ITEMS_CANTIDAD_LISTA,
  MENSAJE_MESA_ID_INVALIDO,
  MENSAJE_PEDIDO_ID_INVALIDO,
  MENSAJE_PEDIDO_NO_ENCONTRADO,
  MENSAJE_PRODUCTO_ID_INVALIDO,
  MIN_CANTIDAD_ITEM,
  MIN_ITEMS_PEDIDO,
  cambiarEstadoPedido,
  crearPedido,
  estadoDominioAGraphQL,
  listarPedidos,
  obtenerPedidoPorId,
} from '../../services/pedidos.service';
import type { Pedido, PedidoItem } from '../../tipos';
import { ErrorValidacion } from '../../validacion';
import type { ContextoGraphQL } from '../contexto';
import {
  errorEntradaInvalida,
  errorNoEncontrado,
  exigirRol,
  validarConZod,
} from '../errores';
import type { Resolvers } from '../generated/types';
import { esquemaLimiteListado, LIMITE_LISTADO_DEFECTO } from '../seguridad';

export { estadoDominioAGraphQL };

export const MENSAJE_INPUT_INVALIDO = 'Los datos del pedido no son válidos.';

export const ROLES_VER_COLA = ['barista', 'mozo', 'admin'] as const;
const ROLES_CAMBIAR_ESTADO = ['barista', 'admin'] as const;

export const esquemaIdMesa = z
  .number({ invalid_type_error: MENSAJE_MESA_ID_INVALIDO })
  .int(MENSAJE_MESA_ID_INVALIDO)
  .min(1, MENSAJE_MESA_ID_INVALIDO)
  .max(MAX_ID_POSTGRES, MENSAJE_MESA_ID_INVALIDO);

/** Se mantiene como texto (entrada == salida) y se convierte con `Number()` en el resolver. */
export const esquemaIdProductoPedido = z
  .string({ invalid_type_error: MENSAJE_PRODUCTO_ID_INVALIDO })
  .regex(/^[1-9][0-9]{0,9}$/, MENSAJE_PRODUCTO_ID_INVALIDO)
  .refine((valor) => Number(valor) <= MAX_ID_POSTGRES, MENSAJE_PRODUCTO_ID_INVALIDO);

/** Se mantiene como texto (entrada == salida) y se convierte con `Number()` en el resolver. */
export const esquemaIdPedido = z
  .string({ invalid_type_error: MENSAJE_PEDIDO_ID_INVALIDO })
  .regex(/^[1-9][0-9]{0,9}$/, MENSAJE_PEDIDO_ID_INVALIDO)
  .refine((valor) => Number(valor) <= MAX_ID_POSTGRES, MENSAJE_PEDIDO_ID_INVALIDO);

export const esquemaCantidadItem = z
  .number({ invalid_type_error: MENSAJE_CANTIDAD_ITEM_INVALIDA })
  .int(MENSAJE_CANTIDAD_ITEM_INVALIDA)
  .min(MIN_CANTIDAD_ITEM, MENSAJE_CANTIDAD_ITEM_INVALIDA)
  .max(MAX_CANTIDAD_ITEM, MENSAJE_CANTIDAD_ITEM_INVALIDA);

export const esquemaItemPedido = z
  .object(
    {
      productoId: esquemaIdProductoPedido,
      cantidad: esquemaCantidadItem,
    },
    { invalid_type_error: MENSAJE_INPUT_INVALIDO }
  )
  .strict(MENSAJE_INPUT_INVALIDO);

export const esquemaNuevoPedido = z
  .object(
    {
      mesaId: esquemaIdMesa.nullish(),
      items: z
        .array(esquemaItemPedido, { invalid_type_error: MENSAJE_ITEMS_CANTIDAD_LISTA })
        .min(MIN_ITEMS_PEDIDO, MENSAJE_ITEMS_CANTIDAD_LISTA)
        .max(MAX_ITEMS_PEDIDO, MENSAJE_ITEMS_CANTIDAD_LISTA),
    },
    { invalid_type_error: MENSAJE_INPUT_INVALIDO }
  )
  .strict(MENSAJE_INPUT_INVALIDO);

export const esquemaEstadoPedido = z.enum(
  ['PENDIENTE', 'EN_PREPARACION', 'LISTO', 'ENTREGADO', 'CANCELADO'],
  { message: MENSAJE_ESTADO_PEDIDO_INVALIDO }
);

export const esquemaFiltroPedidos = z
  .object(
    {
      mesaId: esquemaIdMesa.nullish(),
      estado: esquemaEstadoPedido.nullish(),
      limit: esquemaLimiteListado,
    },
    { invalid_type_error: MENSAJE_INPUT_INVALIDO }
  )
  .strict(MENSAJE_INPUT_INVALIDO);

export const esquemaCambiarEstadoPedido = z
  .object(
    {
      id: esquemaIdPedido,
      estado: esquemaEstadoPedido,
    },
    { invalid_type_error: MENSAJE_INPUT_INVALIDO }
  )
  .strict(MENSAJE_INPUT_INVALIDO);

function aIso8601(fecha: Date | string): string {
  return fecha instanceof Date ? fecha.toISOString() : new Date(fecha).toISOString();
}

export function totalDePedido(pedido: Pedido): number {
  return Number(pedido.total);
}

export function creadoEnDePedido(pedido: Pedido): string {
  return aIso8601(pedido.creado_en);
}

export function subtotalDeItem(item: PedidoItem): number {
  return Number(item.precio_unitario) * item.cantidad;
}

export const pedidoResolvers: Resolvers<ContextoGraphQL> = {
  Query: {
    pedido: async (_parent, args) => {
      const id = Number(validarConZod(esquemaIdPedido, args.id));
      return obtenerPedidoPorId(id);
    },
    pedidos: async (_parent, args, context) => {
      exigirRol(context, ROLES_VER_COLA);
      const filtro = validarConZod(esquemaFiltroPedidos, args);
      try {
        return await listarPedidos({
          mesaId: filtro.mesaId ?? null,
          estado: filtro.estado ?? null,
          limit: filtro.limit ?? LIMITE_LISTADO_DEFECTO,
        });
      } catch (err: unknown) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
  },
  Mutation: {
    crearPedido: async (_parent, args) => {
      const entrada = validarConZod(esquemaNuevoPedido, args.input);
      try {
        return await crearPedido({
          mesaId: entrada.mesaId ?? null,
          items: entrada.items.map((item) => ({
            productoId: Number(item.productoId),
            cantidad: item.cantidad,
          })),
        });
      } catch (err: unknown) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
    cambiarEstadoPedido: async (_parent, args, context) => {
      exigirRol(context, ROLES_CAMBIAR_ESTADO);
      const { id, estado } = validarConZod(esquemaCambiarEstadoPedido, args);
      try {
        const actualizado = await cambiarEstadoPedido(Number(id), estado);
        if (!actualizado) {
          throw errorNoEncontrado(MENSAJE_PEDIDO_NO_ENCONTRADO);
        }
        return actualizado;
      } catch (err: unknown) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
  },
  Pedido: {
    id: (pedido: Pedido) => String(pedido.id),
    estado: (pedido: Pedido) => estadoDominioAGraphQL(pedido.estado),
    total: totalDePedido,
    creadoEn: creadoEnDePedido,
    mesa: async (pedido: Pedido, _args, context) =>
      pedido.mesa_id == null ? null : context.loaders.mesaPorId.load(pedido.mesa_id),
    items: async (pedido: Pedido, _args, context) => [
      ...(await context.loaders.itemsPorPedidoId.load(pedido.id)),
    ],
  },
  ItemPedido: {
    cantidad: (item: PedidoItem) => item.cantidad,
    subtotal: subtotalDeItem,
    // El loader usa `obtenerProductosPorIds` (sin filtrar `activo = true`) para no romper pedidos históricos.
    producto: async (item: PedidoItem, _args, context) => {
      const producto = await context.loaders.productoPorId.load(item.producto_id);
      if (!producto) {
        throw new Error('Producto de ítem no encontrado.');
      }
      return producto;
    },
  },
};
