import type { ContextoGraphQL } from '../contexto';
import type { Resolvers } from '../generated/types';
import { adminResolvers } from './admin.resolvers';
import { mesaResolvers } from './mesa.resolvers';
import { pedidoResolvers } from './pedido.resolvers';
import { productoResolvers } from './producto.resolvers';
import { resenaResolvers } from './resena.resolvers';
import { mapearRolAGraphQL, usuarioResolvers } from './usuario.resolvers';

export { mapearRolAGraphQL };

export const resolversBase: Resolvers<ContextoGraphQL> = {
  Producto: productoResolvers.Producto,
  Pedido: pedidoResolvers.Pedido,
  ItemPedido: pedidoResolvers.ItemPedido,
  Mesa: mesaResolvers.Mesa,
  Query: {
    ...usuarioResolvers.Query,
    ...productoResolvers.Query,
    ...pedidoResolvers.Query,
    ...resenaResolvers.Query,
    ...adminResolvers.Query,
  },
  Mutation: {
    ...usuarioResolvers.Mutation,
    ...pedidoResolvers.Mutation,
    ...resenaResolvers.Mutation,
    ...adminResolvers.Mutation,
  },
};
