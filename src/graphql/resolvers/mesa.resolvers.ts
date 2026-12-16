import type { Mesa } from '../../tipos';
import type { ContextoGraphQL } from '../contexto';
import type { Resolvers } from '../generated/types';

export function idDeMesa(mesa: Mesa): string {
  return String(mesa.id);
}

export function numeroDeMesa(mesa: Mesa): number {
  return mesa.numero;
}

/**
 * Field resolvers de `Mesa` necesarios para `crearPedido` (010).
 * `Mesa.pedidos` y su control de rol (Falla #30) corresponden a la 018.
 */
export const mesaResolvers: Resolvers<ContextoGraphQL> = {
  Mesa: {
    id: idDeMesa,
    numero: numeroDeMesa,
  },
};
