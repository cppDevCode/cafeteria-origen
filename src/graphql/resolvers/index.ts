import type { ContextoGraphQL } from '../contexto';
import type { Resolvers } from '../generated/types';
import { mapearRolAGraphQL, usuarioResolvers } from './usuario.resolvers';

export { mapearRolAGraphQL };

export const resolversBase: Resolvers<ContextoGraphQL> = {
  Query: {
    ...usuarioResolvers.Query,
  },
  Mutation: {
    ...usuarioResolvers.Mutation,
  },
};
