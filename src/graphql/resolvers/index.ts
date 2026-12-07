import type { Rol as RolDominio } from '../../tipos';
import type { ContextoGraphQL } from '../contexto';
import type { Resolvers, Rol as RolGraphQL } from '../generated/types';
import { resenaResolvers } from './resena.resolvers';

const MAPA_ROL_GRAPHQL: Readonly<Record<RolDominio, RolGraphQL>> = {
  admin: 'ADMIN',
  barista: 'BARISTA',
  mozo: 'MOZO',
  cliente: 'CLIENTE',
};

export function mapearRolAGraphQL(rol: RolDominio): RolGraphQL {
  return MAPA_ROL_GRAPHQL[rol];
}

export const resolversBase: Resolvers<ContextoGraphQL> = {
  Query: {
    yo: (_parent, _args, context) => {
      if (!context.usuario) {
        return null;
      }
      return {
        id: String(context.usuario.id),
        usuario: context.usuario.username,
        rol: mapearRolAGraphQL(context.usuario.rol),
      };
    },
    ...resenaResolvers.Query,
  },
  Mutation: {
    ...resenaResolvers.Mutation,
  },
};
