import fs from 'fs';
import path from 'path';
import { ApolloServer } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import type { RequestHandler } from 'express';
import { crearContexto, type ContextoGraphQL } from './contexto';
import type { Resolvers } from './generated/types';
import { resolversBase } from './resolvers';
import { formatearErrorGraphQL } from './seguridad';

const RUTA_SCHEMA = path.join(__dirname, 'schema.graphql');
const typeDefs = fs.readFileSync(RUTA_SCHEMA, 'utf8');

function combinarResolvers(
  base: Resolvers<ContextoGraphQL>,
  extra?: Resolvers<ContextoGraphQL>
): Resolvers<ContextoGraphQL> {
  if (!extra) return base;
  return {
    ...base,
    ...extra,
    Query: {
      ...base.Query,
      ...extra.Query,
    },
    Mutation: {
      ...base.Mutation,
      ...extra.Mutation,
    },
  };
}

/**
 * Crea una instancia de Apollo Server 4 con el contrato SDL como única fuente
 * de verdad, prevención CSRF activa y formateo seguro de errores.
 */
export function crearServidorApollo(
  resolversExtra?: Resolvers<ContextoGraphQL>
): ApolloServer<ContextoGraphQL> {
  return new ApolloServer<ContextoGraphQL>({
    typeDefs,
    resolvers: combinarResolvers(resolversBase, resolversExtra),
    csrfPrevention: true,
    formatError: formatearErrorGraphQL,
  });
}

let promesaMiddlewareGraphQL: Promise<RequestHandler> | null = null;

async function inicializarMiddlewareGraphQL(): Promise<RequestHandler> {
  const servidor = crearServidorApollo();
  await servidor.start();
  return expressMiddleware(servidor, {
    context: async ({ req, res }) => crearContexto(req, res),
  });
}

/**
 * Devuelve un middleware Express que inicia perezosamente una única instancia
 * de Apollo Server y delega las peticiones de `/graphql`.
 */
export function crearMiddlewareGraphQL(): RequestHandler {
  return (req, res, next) => {
    if (!promesaMiddlewareGraphQL) {
      promesaMiddlewareGraphQL = inicializarMiddlewareGraphQL();
    }
    promesaMiddlewareGraphQL
      .then((handler) => handler(req, res, next))
      .catch(next);
  };
}
