import type { NextFunction, Request, Response } from 'express';
import {
  GraphQLError,
  Kind,
  parse,
  type GraphQLFormattedError,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';

export {
  limpiarFallosCuentaLogin,
  MAX_INTENTOS_LOGIN_CUENTA,
  MAX_INTENTOS_LOGIN_IP,
  MENSAJE_DEMASIADOS_INTENTOS_LOGIN,
  obtenerIpCliente,
  registrarFalloRateLimitLogin,
  reiniciarRateLimitLogin,
  VENTANA_LOGIN_MS,
  verificarRateLimitLogin,
  type SolicitudConIp,
} from './rate-limit';

export const MAX_ALIAS_POR_OPERACION = 5;
export const MENSAJE_LIMITE_ALIAS = 'La operación supera el máximo permitido de 5 alias.';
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

function contarAliasEnSeleccion(
  selectionSet: SelectionSetNode,
  context: ValidationContext,
  fragmentosEnCurso: ReadonlySet<string>
): number {
  let total = 0;

  for (const seleccion of selectionSet.selections) {
    if (seleccion.kind === Kind.FIELD) {
      if (seleccion.alias) {
        total += 1;
      }
      if (seleccion.selectionSet) {
        total += contarAliasEnSeleccion(seleccion.selectionSet, context, fragmentosEnCurso);
      }
      continue;
    }

    if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      total += contarAliasEnSeleccion(seleccion.selectionSet, context, fragmentosEnCurso);
      continue;
    }

    if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombre = seleccion.name.value;
      if (fragmentosEnCurso.has(nombre)) {
        continue;
      }

      const fragmento = context.getFragment(nombre);
      if (!fragmento) {
        continue;
      }

      const siguientes = new Set(fragmentosEnCurso);
      siguientes.add(nombre);
      total += contarAliasEnSeleccion(fragmento.selectionSet, context, siguientes);
    }
  }

  return total;
}

/**
 * Regla AST que limita la cantidad de alias por operación (incluyendo alias
 * expandidos dentro de fragmentos inline y nombrados) para mitigar la Falla #26.
 */
export function limiteDeAlias(maxAlias = MAX_ALIAS_POR_OPERACION): ValidationRule {
  const limite = Math.max(0, Math.floor(maxAlias));

  return (context: ValidationContext) => ({
    OperationDefinition(operacion: OperationDefinitionNode) {
      const totalAlias = contarAliasEnSeleccion(operacion.selectionSet, context, new Set());
      if (totalAlias > limite) {
        context.reportError(
          new GraphQLError(MENSAJE_LIMITE_ALIAS, {
            nodes: [operacion],
            extensions: {
              code: 'BAD_USER_INPUT',
              codigoSeguridad: 'BAD_USER_INPUT',
            },
          })
        );
      }
    },
  });
}

/**
 * Formateador centralizado de errores GraphQL:
 * - Traduce el rechazo de introspección en producción al castellano sin revelar el motor.
 * - Restituye `codigoSeguridad` para reglas AST cuya clasificación pisa Apollo Server 4.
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

  // Apollo Server 4 sobreescribe `extensions.code` con GRAPHQL_VALIDATION_FAILED
  // en errores de `validationRules`, conservando el resto de `extensions`.
  const codigoSeguridad = formattedError.extensions?.codigoSeguridad;
  if (
    typeof codigoSeguridad === 'string' &&
    CODIGOS_CONTROLADOS.has(codigoSeguridad) &&
    codigoSeguridad !== 'INTERNAL_SERVER_ERROR'
  ) {
    return {
      message: formattedError.message,
      ...(formattedError.locations ? { locations: formattedError.locations } : {}),
      ...(formattedError.path ? { path: formattedError.path } : {}),
      extensions: { code: codigoSeguridad },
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
