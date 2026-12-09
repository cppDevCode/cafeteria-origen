import type { NextFunction, Request, Response } from 'express';
import { Kind, parse, type GraphQLFormattedError } from 'graphql';

export const MENSAJE_INTROSPECCION_DESHABILITADA =
  'La introspección del esquema está deshabilitada en producción.';

const CODIGOS_CONTROLADOS: ReadonlySet<string> = new Set([
  'BAD_USER_INPUT',
  'NOT_FOUND',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'TOO_MANY_REQUESTS',
  'GRAPHQL_VALIDATION_FAILED',
  'GRAPHQL_PARSE_FAILED',
  'BAD_REQUEST',
]);

/**
 * Evalúa de forma estricta si el entorno indicado (o `process.env.NODE_ENV`
 * cuando se omite) corresponde a producción (`'production'`).
 */
export function esEntornoProduccion(entorno?: string): boolean {
  return (entorno ?? process.env.NODE_ENV) === 'production';
}

/**
 * Determina mediante el AST de GraphQL si el documento enviado contiene alguna
 * operación `mutation`, evitando evasiones con comentarios o saltos de línea.
 */
export function contieneMutacion(documentoQuery: string): boolean {
  try {
    const ast = parse(documentoQuery);
    return ast.definitions.some(
      (def) => def.kind === Kind.OPERATION_DEFINITION && def.operation === 'mutation'
    );
  } catch {
    return /^\s*mutation\b/im.test(documentoQuery);
  }
}

/**
 * Guardia HTTP que prohíbe ejecutar mutaciones mediante peticiones `GET /graphql`.
 */
export function rechazarMutacionesPorGet(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (req.method.toUpperCase() !== 'GET') {
    next();
    return;
  }

  const queryParam = typeof req.query.query === 'string' ? req.query.query : '';
  if (queryParam && contieneMutacion(queryParam)) {
    res.status(405).json({
      data: null,
      errors: [
        {
          message: 'Las mutaciones solo se aceptan mediante POST /graphql.',
          extensions: { code: 'BAD_USER_INPUT' },
        },
      ],
    });
    return;
  }

  next();
}

/**
 * Formateador centralizado de errores GraphQL:
 * - Traduce el rechazo de introspección en producción al castellano sin revelar el motor.
 * - Preserva `message` y `extensions.code` de los errores controlados del dominio.
 * - Elimina siempre `stacktrace` y metadatos internos.
 * - Enmascara cualquier excepción no prevista (incluyendo errores SQL) como
 *   `INTERNAL_SERVER_ERROR` con mensaje genérico en castellano.
 */
export function formatearErrorGraphQL(
  formattedError: GraphQLFormattedError,
  _error: unknown
): GraphQLFormattedError {
  if (formattedError.extensions?.validationErrorCode === 'INTROSPECTION_DISABLED') {
    return {
      message: MENSAJE_INTROSPECCION_DESHABILITADA,
      ...(formattedError.locations ? { locations: formattedError.locations } : {}),
      ...(formattedError.path ? { path: formattedError.path } : {}),
      extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
    };
  }

  const codigoOriginal =
    typeof formattedError.extensions?.code === 'string'
      ? formattedError.extensions.code
      : 'INTERNAL_SERVER_ERROR';

  if (CODIGOS_CONTROLADOS.has(codigoOriginal) && codigoOriginal !== 'INTERNAL_SERVER_ERROR') {
    return {
      message: formattedError.message,
      ...(formattedError.locations ? { locations: formattedError.locations } : {}),
      ...(formattedError.path ? { path: formattedError.path } : {}),
      extensions: { code: codigoOriginal },
    };
  }

  return {
    message: 'Ocurrió un error interno.',
    ...(formattedError.locations ? { locations: formattedError.locations } : {}),
    ...(formattedError.path ? { path: formattedError.path } : {}),
    extensions: { code: 'INTERNAL_SERVER_ERROR' },
  };
}
