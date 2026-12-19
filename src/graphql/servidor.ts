import fs from 'fs';
import path from 'path';
import { ApolloServer, type ApolloServerOptions } from '@apollo/server';
import { expressMiddleware } from '@apollo/server/express4';
import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';
import type { RequestHandler } from 'express';
import { crearContexto, type ContextoGraphQL } from './contexto';
import type { Resolvers } from './generated/types';
import { resolversBase } from './resolvers';
import {
  testResolvers,
  TYPE_DEFS_TEST,
  type ResolversEntornoTest,
} from './resolvers/test.resolvers';
import {
  esEntornoProduccion,
  esEntornoTest,
  formatearErrorGraphQL,
  limiteDeAlias,
  limiteDeCosto,
  limiteDeProfundidad,
  MAX_ALIAS_POR_OPERACION,
  MAX_COSTO_CONSULTA,
  MAX_PROFUNDIDAD_CONSULTA,
} from './seguridad';

const RUTA_SCHEMA = path.join(__dirname, 'schema.graphql');
const typeDefsBase = fs.readFileSync(RUTA_SCHEMA, 'utf8');

export interface OpcionesServidorApollo {
  readonly entorno?: string;
}

type ResolversApollo = NonNullable<ApolloServerOptions<ContextoGraphQL>['resolvers']>;

function combinarResolvers(
  base: Resolvers<ContextoGraphQL>,
  entornoTest?: ResolversEntornoTest,
  extra?: Resolvers<ContextoGraphQL>
): ResolversApollo {
  const mutacionesCombinadas = {
    ...base.Mutation,
    ...(entornoTest ? entornoTest.Mutation : {}),
    ...(extra?.Mutation ?? {}),
  };

  const combinados: Resolvers<ContextoGraphQL> = {
    ...base,
    ...(extra ?? {}),
    Query: {
      ...base.Query,
      ...(extra?.Query ?? {}),
    },
    Mutation: mutacionesCombinadas as Resolvers<ContextoGraphQL>['Mutation'],
  };

  return combinados;
}

/**
 * Crea una instancia de Apollo Server 4 con el contrato SDL como única fuente
 * de verdad, prevención CSRF activa, batching HTTP deshabilitado (Falla #29),
 * formateo seguro de errores, bloqueo de introspección + Sandbox cuando el
 * entorno es producción (Falla #25) y mutaciones de prueba exclusivas de
 * `NODE_ENV === 'test'`.
 */
export function crearServidorApollo(
  resolversExtra?: Resolvers<ContextoGraphQL>,
  opciones?: OpcionesServidorApollo
): ApolloServer<ContextoGraphQL> {
  const entornoEfectivo = opciones?.entorno ?? process.env.NODE_ENV;
  const enProduccion = esEntornoProduccion(entornoEfectivo);
  const enTest = esEntornoTest(entornoEfectivo);

  return new ApolloServer<ContextoGraphQL>({
    typeDefs: enTest ? [typeDefsBase, TYPE_DEFS_TEST] : typeDefsBase,
    resolvers: combinarResolvers(
      resolversBase,
      enTest ? testResolvers : undefined,
      resolversExtra
    ),
    allowBatchedHttpRequests: false,
    csrfPrevention: true,
    introspection: !enProduccion,
    validationRules: [
      limiteDeAlias(MAX_ALIAS_POR_OPERACION),
      limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA),
      limiteDeCosto(MAX_COSTO_CONSULTA),
    ],
    plugins: enProduccion ? [ApolloServerPluginLandingPageDisabled()] : [],
    formatError: (formattedError, error) =>
      formatearErrorGraphQL(
        formattedError,
        error,
        enProduccion ? 'production' : 'development'
      ),
  });
}

let promesaMiddlewareDesarrollo: Promise<RequestHandler> | null = null;
let promesaMiddlewareProduccion: Promise<RequestHandler> | null = null;
let promesaMiddlewareTest: Promise<RequestHandler> | null = null;

async function inicializarMiddlewareGraphQL(entorno: string): Promise<RequestHandler> {
  const servidor = crearServidorApollo(undefined, { entorno });
  await servidor.start();
  return expressMiddleware(servidor, {
    context: async ({ req, res }) => crearContexto(req, res),
  });
}

/**
 * Devuelve un middleware Express que enruta hacia la instancia configurada
 * según el entorno activo (`production`, `test` o `development`), garantizando que
 * en producción nunca queden habilitados la introspección ni Apollo Sandbox y
 * que `resetear`/`sembrar` solo existan en `test`.
 */
export function crearMiddlewareGraphQL(): RequestHandler {
  return (req, res, next) => {
    if (esEntornoProduccion()) {
      if (!promesaMiddlewareProduccion) {
        promesaMiddlewareProduccion = inicializarMiddlewareGraphQL('production');
      }
      promesaMiddlewareProduccion
        .then((handler) => handler(req, res, next))
        .catch(next);
      return;
    }

    if (esEntornoTest()) {
      if (!promesaMiddlewareTest) {
        promesaMiddlewareTest = inicializarMiddlewareGraphQL('test');
      }
      promesaMiddlewareTest
        .then((handler) => handler(req, res, next))
        .catch(next);
      return;
    }

    if (!promesaMiddlewareDesarrollo) {
      promesaMiddlewareDesarrollo = inicializarMiddlewareGraphQL('development');
    }
    promesaMiddlewareDesarrollo
      .then((handler) => handler(req, res, next))
      .catch(next);
  };
}
