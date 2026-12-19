import type { NextFunction, Request, Response } from 'express';
import {
  GraphQLError,
  Kind,
  parse,
  type FieldNode,
  type FragmentDefinitionNode,
  type GraphQLFormattedError,
  type GraphQLSchema,
  type GraphQLType,
  type OperationDefinitionNode,
  type SelectionSetNode,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';
import { z } from 'zod';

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
export const MAX_PROFUNDIDAD_CONSULTA = 6;
export const MENSAJE_LIMITE_PROFUNDIDAD =
  'La consulta supera la profundidad máxima permitida de 6 niveles.';
export const MAX_COSTO_CONSULTA = 1000;
export const COSTO_CAMPO_ESCALAR = 1;
export const COSTO_CAMPO_OBJETO = 2;
export const COSTO_BASE_LISTA = 5;
export const FACTOR_LISTA_DEFECTO = 10;
export const FACTOR_LISTA_CORTA = 5;
export const MENSAJE_LIMITE_COSTO =
  'La consulta supera el presupuesto máximo de costo permitido.';
export const MIN_LIMITE_LISTADO = 1;
export const MAX_LIMITE_LISTADO = 100;
export const LIMITE_LISTADO_DEFECTO = 50;
export const MENSAJE_LIMITE_LISTADO =
  'El límite de resultados debe ser un entero entre 1 y 100.';

export const esquemaLimiteListado = z
  .number({ invalid_type_error: MENSAJE_LIMITE_LISTADO })
  .int(MENSAJE_LIMITE_LISTADO)
  .min(MIN_LIMITE_LISTADO, MENSAJE_LIMITE_LISTADO)
  .max(MAX_LIMITE_LISTADO, MENSAJE_LIMITE_LISTADO)
  .nullish();
export const MENSAJE_INTROSPECCION_DESHABILITADA =
  'La introspección del esquema está deshabilitada en producción.';
export const CABECERAS_PREFLIGHT_CSRF: readonly string[] = [
  'apollo-require-preflight',
  'x-apollo-operation-name',
];
export const MENSAJE_BATCHING_DESHABILITADO =
  'El envío de operaciones en lote (batching HTTP) está deshabilitado.';
export const MENSAJE_CSRF_BLOQUEADO =
  'Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida.';
export const MENSAJE_CONTENIDO_JSON_REQUERIDO =
  'Las peticiones POST a /graphql requieren Content-Type: application/json.';
export const LIMITE_BODY_GRAPHQL = '100kb';
export const MAX_BYTES_BODY_GRAPHQL = 100 * 1024;
export const MENSAJE_TAMANO_EXCEDIDO_GRAPHQL =
  'La solicitud supera el tamaño máximo permitido de 100 KB.';

const CONTENT_TYPES_SIMPLES_SIN_PREFLIGHT: ReadonlySet<string> = new Set([
  'text/plain',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
]);
export const MENSAJE_CONSULTA_INVALIDA = 'La consulta GraphQL no es válida.';
export const MENSAJE_VARIABLES_INVALIDAS =
  'Los datos enviados en las variables de la consulta no son válidos.';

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
 * Evalúa de forma estricta si el entorno indicado (o `process.env.NODE_ENV`
 * cuando se omite) corresponde al entorno de pruebas (`'test'`).
 */
export function esEntornoTest(entorno?: string): boolean {
  return (entorno ?? process.env.NODE_ENV) === 'test';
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

function esGraphQLError(error: unknown): error is GraphQLError {
  if (error instanceof GraphQLError) {
    return true;
  }
  // Cuando `graphql` convive en CJS (Apollo Server) y ESM (Vitest), `instanceof`
  // no cruza entre módulos aunque la instancia sea un `GraphQLError` real;
  // `graphql-js` define `Symbol.toStringTag = 'GraphQLError'` en su prototipo.
  return error instanceof Error && Object.prototype.toString.call(error) === '[object GraphQLError]';
}

/**
 * Determina mediante el AST de GraphQL si un error corresponde a un fallo de
 * coerción de variables (`Kind.VARIABLE_DEFINITION`) generado por `graphql-js`.
 */
export function esErrorCoercionVariable(error: unknown): boolean {
  if (!esGraphQLError(error)) {
    return false;
  }
  return Boolean(error.nodes?.some((nodo) => nodo.kind === Kind.VARIABLE_DEFINITION));
}

function tieneCodigoSeguridadControlado(formattedError: GraphQLFormattedError): boolean {
  const codigoSeguridad = formattedError.extensions?.codigoSeguridad;
  return typeof codigoSeguridad === 'string' && CODIGOS_CONTROLADOS.has(codigoSeguridad);
}

function construirErrorFormateado(
  formattedError: GraphQLFormattedError,
  mensaje: string,
  codigo: string
): GraphQLFormattedError {
  return {
    message: mensaje,
    ...(formattedError.locations ? { locations: formattedError.locations } : {}),
    ...(formattedError.path ? { path: formattedError.path } : {}),
    extensions: { code: codigo },
  };
}

/**
 * Extrae y normaliza la esencia MIME de una cabecera `Content-Type`
 * descartando parámetros opcionales como `; charset=utf-8`.
 */
export function extraerEsenciaMime(contentType?: string): string | null {
  if (typeof contentType !== 'string') {
    return null;
  }
  const esencia = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return esencia.length > 0 ? esencia : null;
}

/**
 * Comprueba si existen cabeceras personalizadas no simples exigidas por la
 * protección anti-CSRF de Apollo (`Apollo-Require-Preflight` o `X-Apollo-Operation-Name`).
 */
export function tieneCabeceraPreflightCsrf(
  headers: Readonly<Record<string, string | string[] | undefined>>
): boolean {
  for (const [nombre, valor] of Object.entries(headers)) {
    if (!CABECERAS_PREFLIGHT_CSRF.includes(nombre.toLowerCase())) {
      continue;
    }
    if (typeof valor === 'string' && valor.trim().length > 0) {
      return true;
    }
    if (Array.isArray(valor) && valor.some((item) => item.trim().length > 0)) {
      return true;
    }
  }
  return false;
}

/**
 * Determina si un `Content-Type` corresponde a un tipo simple capaz de enviarse
 * sin preflight CORS desde navegadores (Falla #8 TP4).
 */
export function esContentTypeSimpleSinPreflight(contentType?: string): boolean {
  const esencia = extraerEsenciaMime(contentType);
  return esencia === null || CONTENT_TYPES_SIMPLES_SIN_PREFLIGHT.has(esencia);
}

function esContentTypeJson(contentType?: string): boolean {
  const esencia = extraerEsenciaMime(contentType);
  if (esencia === null) {
    return false;
  }
  return (
    esencia === 'application/json' ||
    (esencia.startsWith('application/') && esencia.endsWith('+json'))
  );
}

/**
 * Middleware anti-CSRF previo a `express.json()` en `POST /graphql`: bloquea
 * peticiones simples sin preflight y evita HTTP 500 de Apollo ante cuerpos no JSON.
 */
export function protegerCsrfGraphQL(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (req.method.toUpperCase() !== 'POST') {
    next();
    return;
  }

  const rawContentType = req.headers['content-type'];
  const contentType = Array.isArray(rawContentType) ? rawContentType[0] : rawContentType;

  if (esContentTypeSimpleSinPreflight(contentType) && !tieneCabeceraPreflightCsrf(req.headers)) {
    res.status(400).json({
      data: null,
      errors: [
        {
          message: MENSAJE_CSRF_BLOQUEADO,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });
    return;
  }

  if (!esContentTypeJson(contentType)) {
    res.status(400).json({
      data: null,
      errors: [
        {
          message: MENSAJE_CONTENIDO_JSON_REQUERIDO,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });
    return;
  }

  next();
}

interface ErrorTamanoBodyParser {
  readonly type?: unknown;
  readonly status?: unknown;
  readonly statusCode?: unknown;
}

function esErrorTamanoExcedido(err: unknown): err is ErrorTamanoBodyParser {
  if (!esObjeto(err)) {
    return false;
  }
  return err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413;
}

/**
 * Middleware de error posterior a `express.json({ limit: LIMITE_BODY_GRAPHQL })`
 * en `/graphql` (Falla #32): traduce el rechazo de tamaño excedido al contrato
 * GraphQL en castellano y delega cualquier otro error sin alterarlo.
 */
export function manejarErrorTamanoGraphQL(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (esErrorTamanoExcedido(err)) {
    res.status(413).json({
      data: null,
      errors: [
        {
          message: MENSAJE_TAMANO_EXCEDIDO_GRAPHQL,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });
    return;
  }

  next(err);
}

/**
 * Rechaza operaciones GraphQL enviadas en lote mediante arreglos JSON (Falla #29)
 * antes de construir el contexto o ejecutar resolvers.
 */
export function rechazarBatchingHttp(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (req.method.toUpperCase() === 'POST' && Array.isArray(req.body)) {
    res.status(400).json({
      data: null,
      errors: [
        {
          message: MENSAJE_BATCHING_DESHABILITADO,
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

function calcularProfundidadSeleccion(
  selectionSet: SelectionSetNode,
  context: ValidationContext,
  nivelActual: number,
  fragmentosEnCurso: ReadonlySet<string>
): number {
  let maxProfundidad = nivelActual;

  for (const seleccion of selectionSet.selections) {
    if (seleccion.kind === Kind.FIELD) {
      const nivelCampo = nivelActual + 1;
      const profundidadRama = seleccion.selectionSet
        ? calcularProfundidadSeleccion(
            seleccion.selectionSet,
            context,
            nivelCampo,
            fragmentosEnCurso
          )
        : nivelCampo;
      if (profundidadRama > maxProfundidad) {
        maxProfundidad = profundidadRama;
      }
      continue;
    }

    if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      const profundidadInline = calcularProfundidadSeleccion(
        seleccion.selectionSet,
        context,
        nivelActual,
        fragmentosEnCurso
      );
      if (profundidadInline > maxProfundidad) {
        maxProfundidad = profundidadInline;
      }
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
      const profundidadFragmento = calcularProfundidadSeleccion(
        fragmento.selectionSet,
        context,
        nivelActual,
        siguientes
      );
      if (profundidadFragmento > maxProfundidad) {
        maxProfundidad = profundidadFragmento;
      }
    }
  }

  return maxProfundidad;
}

/**
 * Regla AST que limita la profundidad máxima de selección por operación
 * (expandiendo fragmentos inline y nombrados sin sumar nivel por el fragmento)
 * para mitigar la Falla #27 (consultas profundas/cíclicas).
 */
export function limiteDeProfundidad(
  maxProfundidad = MAX_PROFUNDIDAD_CONSULTA
): ValidationRule {
  const limite = Math.max(1, Math.floor(maxProfundidad));

  return (context: ValidationContext) => ({
    OperationDefinition(operacion: OperationDefinitionNode) {
      const profundidad = calcularProfundidadSeleccion(
        operacion.selectionSet,
        context,
        0,
        new Set()
      );
      if (profundidad > limite) {
        context.reportError(
          new GraphQLError(MENSAJE_LIMITE_PROFUNDIDAD, {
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

function obtenerTipoRaizOperacion(
  schema: GraphQLSchema,
  operacion: OperationDefinitionNode
): GraphQLType | null | undefined {
  if (operacion.operation === 'mutation') {
    return schema.getMutationType();
  }
  if (operacion.operation === 'subscription') {
    return schema.getSubscriptionType();
  }
  return schema.getQueryType();
}

function obtenerFactorLista(campo: FieldNode, tieneArgumentoLimit: boolean): number {
  if (!tieneArgumentoLimit) {
    return FACTOR_LISTA_CORTA;
  }

  const argLimit = campo.arguments?.find((arg) => arg.name.value === 'limit');
  if (argLimit?.value.kind === Kind.INT) {
    const valor = Number.parseInt(argLimit.value.value, 10);
    // Si el literal excede 1..100 se usa el factor por defecto para que Zod rechace con BAD_USER_INPUT.
    if (Number.isInteger(valor) && valor >= MIN_LIMITE_LISTADO && valor <= MAX_LIMITE_LISTADO) {
      return Math.ceil(valor / 5);
    }
  }

  return FACTOR_LISTA_DEFECTO;
}

interface TipoEnvoltorioGraphQL {
  readonly ofType: GraphQLType;
}

interface CampoDefinicionGraphQL {
  readonly type: GraphQLType;
  readonly args: readonly { readonly name: string }[];
}

interface TipoConCamposGraphQL {
  getFields(): Readonly<Record<string, CampoDefinicionGraphQL>>;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

// `graphql` convive en CJS (Apollo Server) y ESM (Vitest); usar `Symbol.toStringTag`
// y guardas estructurales evita el error "Cannot use GraphQLObjectType from another module or realm".
function esTipoNoNulo(tipo: unknown): tipo is TipoEnvoltorioGraphQL {
  return (
    Object.prototype.toString.call(tipo) === '[object GraphQLNonNull]' &&
    esObjeto(tipo) &&
    'ofType' in tipo
  );
}

function esTipoLista(tipo: unknown): tipo is TipoEnvoltorioGraphQL {
  return (
    Object.prototype.toString.call(tipo) === '[object GraphQLList]' &&
    esObjeto(tipo) &&
    'ofType' in tipo
  );
}

function desenvolverTipoSinNulo(tipo: GraphQLType): GraphQLType {
  return esTipoNoNulo(tipo) ? tipo.ofType : tipo;
}

function desenvolverTipoNombrado(tipo: GraphQLType): GraphQLType {
  let actual: GraphQLType = tipo;
  while (esTipoNoNulo(actual) || esTipoLista(actual)) {
    actual = actual.ofType;
  }
  return actual;
}

function tieneCamposGraphQL(tipo: unknown): tipo is TipoConCamposGraphQL {
  return esObjeto(tipo) && typeof tipo.getFields === 'function';
}

function calcularCostoSeleccion(
  selectionSet: SelectionSetNode,
  tipoPadre: GraphQLType | null | undefined,
  schema: GraphQLSchema,
  obtenerFragmento: (nombre: string) => FragmentDefinitionNode | null | undefined,
  fragmentosEnCurso: ReadonlySet<string>
): number {
  const tipoNombrado = tipoPadre ? desenvolverTipoNombrado(tipoPadre) : undefined;
  const camposTipo =
    tipoNombrado && tieneCamposGraphQL(tipoNombrado) ? tipoNombrado.getFields() : undefined;

  let total = 0;

  for (const seleccion of selectionSet.selections) {
    if (seleccion.kind === Kind.FIELD) {
      const definicion = camposTipo?.[seleccion.name.value];
      if (!definicion) {
        total += seleccion.selectionSet
          ? COSTO_CAMPO_OBJETO +
            calcularCostoSeleccion(
              seleccion.selectionSet,
              undefined,
              schema,
              obtenerFragmento,
              fragmentosEnCurso
            )
          : COSTO_CAMPO_ESCALAR;
        continue;
      }

      const tipoSinNull = desenvolverTipoSinNulo(definicion.type);
      if (esTipoLista(tipoSinNull)) {
        const tieneLimit = definicion.args.some((arg) => arg.name === 'limit');
        const factor = obtenerFactorLista(seleccion, tieneLimit);
        const costoHijos = seleccion.selectionSet
          ? calcularCostoSeleccion(
              seleccion.selectionSet,
              tipoSinNull.ofType,
              schema,
              obtenerFragmento,
              fragmentosEnCurso
            )
          : COSTO_CAMPO_ESCALAR;
        total += COSTO_BASE_LISTA + factor * costoHijos;
        continue;
      }

      if (seleccion.selectionSet) {
        total +=
          COSTO_CAMPO_OBJETO +
          calcularCostoSeleccion(
            seleccion.selectionSet,
            definicion.type,
            schema,
            obtenerFragmento,
            fragmentosEnCurso
          );
        continue;
      }

      total += COSTO_CAMPO_ESCALAR;
      continue;
    }

    if (seleccion.kind === Kind.INLINE_FRAGMENT) {
      const tipoCondicion = seleccion.typeCondition
        ? schema.getType(seleccion.typeCondition.name.value)
        : tipoPadre;
      total += calcularCostoSeleccion(
        seleccion.selectionSet,
        tipoCondicion,
        schema,
        obtenerFragmento,
        fragmentosEnCurso
      );
      continue;
    }

    if (seleccion.kind === Kind.FRAGMENT_SPREAD) {
      const nombre = seleccion.name.value;
      if (fragmentosEnCurso.has(nombre)) {
        continue;
      }

      const fragmento = obtenerFragmento(nombre);
      if (!fragmento) {
        continue;
      }

      const tipoFragmento = schema.getType(fragmento.typeCondition.name.value);
      const siguientes = new Set(fragmentosEnCurso);
      siguientes.add(nombre);
      total += calcularCostoSeleccion(
        fragmento.selectionSet,
        tipoFragmento,
        schema,
        obtenerFragmento,
        siguientes
      );
    }
  }

  return total;
}

/**
 * Regla AST de análisis estático de complejidad/costo por operación para
 * mitigar la Falla #28 (consultas costosas). Rechaza con `TOO_MANY_REQUESTS`
 * (`AGENTS.md` §5) antes de ejecutar resolvers o tocar la base de datos.
 */
export function limiteDeCosto(maxCosto = MAX_COSTO_CONSULTA): ValidationRule {
  const presupuesto = Math.max(1, Math.floor(maxCosto));

  return (context: ValidationContext) => ({
    OperationDefinition(operacion: OperationDefinitionNode) {
      const schema = context.getSchema();
      const tipoRaiz = obtenerTipoRaizOperacion(schema, operacion);
      const costo = calcularCostoSeleccion(
        operacion.selectionSet,
        tipoRaiz,
        schema,
        (nombre) => context.getFragment(nombre),
        new Set()
      );
      if (costo > presupuesto) {
        context.reportError(
          new GraphQLError(MENSAJE_LIMITE_COSTO, {
            nodes: [operacion],
            extensions: {
              code: 'TOO_MANY_REQUESTS',
              codigoSeguridad: 'TOO_MANY_REQUESTS',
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
 * - Sanea errores de coerción de variables en todos los entornos para evitar reflejo de entrada.
 * - En producción, reemplaza errores genéricos de validación y parseo para suprimir sugerencias
 *   del esquema (`Did you mean`) y literales reflejados, conservando reglas AST de seguridad.
 * - Preserva `message` y `extensions.code` de los errores controlados del dominio.
 * - Elimina siempre `stacktrace` y metadatos internos.
 * - Enmascara cualquier excepción no prevista (incluyendo errores SQL) como
 *   `INTERNAL_SERVER_ERROR` con mensaje genérico en castellano.
 */
export function formatearErrorGraphQL(
  formattedError: GraphQLFormattedError,
  error: unknown,
  entorno?: string
): GraphQLFormattedError {
  if (formattedError.extensions?.validationErrorCode === 'INTROSPECTION_DISABLED') {
    return construirErrorFormateado(
      formattedError,
      MENSAJE_INTROSPECCION_DESHABILITADA,
      'GRAPHQL_VALIDATION_FAILED'
    );
  }

  if (
    formattedError.message === 'Operation batching disabled.' ||
    formattedError.message === 'No operations found in request.'
  ) {
    return {
      message: MENSAJE_BATCHING_DESHABILITADO,
      ...(formattedError.locations ? { locations: formattedError.locations } : {}),
      ...(formattedError.path ? { path: formattedError.path } : {}),
      extensions: { code: 'BAD_USER_INPUT' },
    };
  }

  if (formattedError.message.includes('Cross-Site Request Forgery (CSRF)')) {
    return {
      message: MENSAJE_CSRF_BLOQUEADO,
      ...(formattedError.locations ? { locations: formattedError.locations } : {}),
      ...(formattedError.path ? { path: formattedError.path } : {}),
      extensions: { code: 'BAD_REQUEST' },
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

  if (codigoOriginal === 'BAD_USER_INPUT' && esErrorCoercionVariable(error)) {
    return construirErrorFormateado(
      formattedError,
      MENSAJE_VARIABLES_INVALIDAS,
      'BAD_USER_INPUT'
    );
  }

  if (esEntornoProduccion(entorno)) {
    const esValidacionGenerica =
      codigoOriginal === 'GRAPHQL_VALIDATION_FAILED' &&
      !tieneCodigoSeguridadControlado(formattedError);
    if (esValidacionGenerica || codigoOriginal === 'GRAPHQL_PARSE_FAILED') {
      return construirErrorFormateado(
        formattedError,
        MENSAJE_CONSULTA_INVALIDA,
        codigoOriginal
      );
    }
  }

  if (CODIGOS_CONTROLADOS.has(codigoOriginal) && codigoOriginal !== 'INTERNAL_SERVER_ERROR') {
    return construirErrorFormateado(formattedError, formattedError.message, codigoOriginal);
  }

  return construirErrorFormateado(
    formattedError,
    'Ocurrió un error interno.',
    'INTERNAL_SERVER_ERROR'
  );
}
