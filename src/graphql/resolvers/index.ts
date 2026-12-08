import type { ContextoGraphQL } from '../contexto';
import { mapearRolAGraphQL, usuarioResolvers } from './usuario.resolvers';
import type { Resolvers, Rol as RolGraphQL } from '../generated/types';
import { resenaResolvers } from './resena.resolvers';

export { mapearRolAGraphQL };

export const resolversBase: Resolvers<ContextoGraphQL> = {
  Query: {
    ...usuarioResolvers.Query,
  },
  Mutation: {
    ...usuarioResolvers.Mutation,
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
