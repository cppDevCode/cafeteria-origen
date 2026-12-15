import type { ContextoGraphQL } from '../contexto';
import type { Resolvers } from '../generated/types';
import { adminResolvers } from './admin.resolvers';
import { productoResolvers } from './producto.resolvers';
import { resenaResolvers } from './resena.resolvers';
import { mapearRolAGraphQL, usuarioResolvers } from './usuario.resolvers';

export { mapearRolAGraphQL };

export const resolversBase: Resolvers<ContextoGraphQL> = {
  Producto: productoResolvers.Producto,
  Query: {
    ...usuarioResolvers.Query,
    ...productoResolvers.Query,
    ...resenaResolvers.Query,
    ...adminResolvers.Query,
  },
  Mutation: {
    ...usuarioResolvers.Mutation,
    ...resenaResolvers.Mutation,
    ...adminResolvers.Mutation,
  },
};
