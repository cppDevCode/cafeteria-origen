import { z } from 'zod';
import { listarPedidos } from '../../services/pedidos.service';
import type { Mesa } from '../../tipos';
import { ErrorValidacion } from '../../validacion';
import type { ContextoGraphQL } from '../contexto';
import {
  errorEntradaInvalida,
  exigirRol,
  validarConZod,
} from '../errores';
import type { Resolvers } from '../generated/types';
import { esquemaLimiteListado, LIMITE_LISTADO_DEFECTO } from '../seguridad';
import {
  esquemaEstadoPedido,
  MENSAJE_INPUT_INVALIDO,
  ROLES_VER_COLA,
} from './pedido.resolvers';

export const esquemaFiltroPedidosDeMesa = z
  .object(
    {
      estado: esquemaEstadoPedido.nullish(),
      limit: esquemaLimiteListado,
    },
    { invalid_type_error: MENSAJE_INPUT_INVALIDO }
  )
  .strict(MENSAJE_INPUT_INVALIDO);

export function idDeMesa(mesa: Mesa): string {
  return String(mesa.id);
}

export function numeroDeMesa(mesa: Mesa): number {
  return mesa.numero;
}

/**
 * Field resolvers de `Mesa`.
 * `Mesa.pedidos` exige rol de barra/salón/admin antes de validar o consultar la base (Falla #30).
 */
export const mesaResolvers: Resolvers<ContextoGraphQL> = {
  Mesa: {
    id: idDeMesa,
    numero: numeroDeMesa,
    pedidos: async (mesa, args, context) => {
      exigirRol(context, ROLES_VER_COLA);
      const filtro = validarConZod(esquemaFiltroPedidosDeMesa, args);
      try {
        return await listarPedidos({
          mesaId: mesa.id,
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
};
