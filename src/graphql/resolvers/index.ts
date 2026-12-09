import type { ContextoGraphQL } from '../contexto';
import type { Resolvers } from '../generated/types';
import { resenaResolvers } from './resena.resolvers';
import { mapearRolAGraphQL, usuarioResolvers } from './usuario.resolvers';

export { mapearRolAGraphQL };

export const resolversBase: Resolvers<ContextoGraphQL> = {
  Query: {
    ...usuarioResolvers.Query,
    ...resenaResolvers.Query,
  },
  Mutation: {
    ...usuarioResolvers.Mutation,
    ...resenaResolvers.Mutation,
  },
};
