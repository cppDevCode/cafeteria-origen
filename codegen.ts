import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
  schema: 'src/graphql/schema.graphql',
  generates: {
    'src/graphql/generated/types.ts': {
      plugins: ['typescript', 'typescript-resolvers'],
      config: {
        contextType: '../contexto#ContextoGraphQL',
        mappers: {
          Producto: '../../tipos#ProductoConPrecio',
          Pedido: '../../tipos#Pedido as PedidoDominio',
          Mesa: '../../tipos#Mesa as MesaDominio',
          ItemPedido: '../../tipos#PedidoItem',
        },
        defaultScalarType: 'unknown',
        enumsAsTypes: true,
        useIndexSignature: false,
      },
    },
  },
};

export default config;
