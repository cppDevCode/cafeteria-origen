import {
  GraphQLError,
  Kind,
  parse,
  type FieldNode,
  type GraphQLFormattedError,
  type VariableDefinitionNode,
} from 'graphql';
import { afterEach, describe, expect, it } from 'vitest';

import {
  esErrorCoercionVariable,
  formatearErrorGraphQL,
  MENSAJE_CONSULTA_INVALIDA,
  MENSAJE_INTROSPECCION_DESHABILITADA,
  MENSAJE_VARIABLES_INVALIDAS,
} from '../../src/graphql/seguridad';

function extraerNodoDefinicionVariable(documento: string, indice = 0): VariableDefinitionNode {
  const ast = parse(documento);
  const definicion = ast.definitions[0];
  if (!definicion || definicion.kind !== Kind.OPERATION_DEFINITION) {
    throw new Error('Se esperaba una OperationDefinitionNode en el AST de prueba.');
  }
  const nodoVariable = definicion.variableDefinitions?.[indice];
  if (!nodoVariable || nodoVariable.kind !== Kind.VARIABLE_DEFINITION) {
    throw new Error(`No se encontró VariableDefinitionNode en el índice ${indice}.`);
  }
  return nodoVariable;
}

function extraerNodoCampo(documento: string): FieldNode {
  const ast = parse(documento);
  const definicion = ast.definitions[0];
  if (!definicion || definicion.kind !== Kind.OPERATION_DEFINITION) {
    throw new Error('Se esperaba una OperationDefinitionNode en el AST de prueba.');
  }
  const seleccion = definicion.selectionSet.selections[0];
  if (!seleccion || seleccion.kind !== Kind.FIELD) {
    throw new Error('No se encontró FieldNode en el AST de prueba.');
  }
  return seleccion;
}

function crearErrorParseoReal(documentoInvalido: string): GraphQLError {
  try {
    parse(documentoInvalido);
  } catch (err) {
    if (err instanceof GraphQLError) {
      return err;
    }
  }
  throw new Error('Se esperaba un GraphQLError al parsear un documento inválido.');
}

describe('019 — Nivel Unitario: Falla #31 (sugerencias del esquema y coerción de variables)', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
  });

  it('CA-1: formatearErrorGraphQL en production reemplaza GRAPHQL_VALIDATION_FAILED sin Did you mean ni nombres del esquema', () => {
    expect(MENSAJE_CONSULTA_INVALIDA).toBe('La consulta GraphQL no es válida.');

    const casos: ReadonlyArray<{
      readonly documento: string;
      readonly mensajeNativo: string;
      readonly extensionesExtra?: Readonly<Record<string, unknown>>;
    }> = [
      {
        documento: '{ usuarioss { id } }',
        mensajeNativo: 'Cannot query field "usuarioss" on type "Query". Did you mean "usuarios"?',
      },
      {
        documento: 'mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }',
        mensajeNativo:
          'Cannot query field "cambiarRool" on type "Mutation". Did you mean "cambiarRol"?',
      },
      {
        documento: 'mutation { crearResena(texto: "Ok", puntaje: "<script>alert(1)</script>") { id } }',
        mensajeNativo: 'Int cannot represent non-integer value: "<script>alert(1)</script>"',
      },
      {
        documento: '{ usuarioss { id } }',
        mensajeNativo: 'Cannot query field "usuarioss" on type "Query". Did you mean "usuarios"?',
        extensionesExtra: { codigoSeguridad: 'CODIGO_NO_CONTROLADO' },
      },
    ];

    for (const caso of casos) {
      const nodoCampo = extraerNodoCampo(caso.documento);
      const errorReal = new GraphQLError(caso.mensajeNativo, {
        nodes: nodoCampo,
        extensions: {
          code: 'GRAPHQL_VALIDATION_FAILED',
          ...caso.extensionesExtra,
        },
      });
      const formattedError: GraphQLFormattedError = {
        message: caso.mensajeNativo,
        locations: [{ line: 1, column: 3 }],
        extensions: {
          code: 'GRAPHQL_VALIDATION_FAILED',
          ...caso.extensionesExtra,
          stacktrace: ['GraphQLError: ...'],
        },
      };

      const salida = formatearErrorGraphQL(formattedError, errorReal, 'production');

      expect(salida.message).toBe(MENSAJE_CONSULTA_INVALIDA);
      expect(salida.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
      expect(salida.locations).toEqual([{ line: 1, column: 3 }]);

      const serializado = JSON.stringify(salida);
      expect(serializado).not.toContain('Did you mean');
      expect(serializado).not.toContain('usuarios');
      expect(serializado).not.toContain('usuarioss');
      expect(serializado).not.toContain('cambiarRol');
      expect(serializado).not.toContain('cambiarRool');
      expect(serializado).not.toContain('Query');
      expect(serializado).not.toContain('Mutation');
      expect(serializado).not.toContain('<script>');
      expect(serializado).not.toContain('stacktrace');
    }

    // También debe respetar process.env.NODE_ENV cuando se omite el tercer parámetro.
    process.env.NODE_ENV = 'production';
    const nodo = extraerNodoCampo('{ usuarioss { id } }');
    const errorPorDefecto = new GraphQLError(
      'Cannot query field "usuarioss" on type "Query". Did you mean "usuarios"?',
      {
        nodes: nodo,
        extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
      }
    );
    const salidaPorDefecto = formatearErrorGraphQL(
      {
        message: errorPorDefecto.message,
        locations: [{ line: 1, column: 3 }],
        extensions: { code: 'GRAPHQL_VALIDATION_FAILED', stacktrace: ['trace'] },
      },
      errorPorDefecto
    );
    expect(salidaPorDefecto.message).toBe(MENSAJE_CONSULTA_INVALIDA);
    expect(salidaPorDefecto.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
  });

  it('CA-3: formatearErrorGraphQL en development y test conserva el mensaje nativo de GRAPHQL_VALIDATION_FAILED con sugerencias', () => {
    const casos: ReadonlyArray<{
      readonly documento: string;
      readonly mensajeNativo: string;
      readonly sugerenciaEsperada: string;
    }> = [
      {
        documento: '{ usuarioss { id } }',
        mensajeNativo: 'Cannot query field "usuarioss" on type "Query". Did you mean "usuarios"?',
        sugerenciaEsperada: 'usuarios',
      },
      {
        documento: 'mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }',
        mensajeNativo:
          'Cannot query field "cambiarRool" on type "Mutation". Did you mean "cambiarRol"?',
        sugerenciaEsperada: 'cambiarRol',
      },
    ];

    for (const entorno of ['development', 'test'] as const) {
      for (const caso of casos) {
        const nodoCampo = extraerNodoCampo(caso.documento);
        const errorReal = new GraphQLError(caso.mensajeNativo, {
          nodes: nodoCampo,
          extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
        });
        const formattedError: GraphQLFormattedError = {
          message: caso.mensajeNativo,
          locations: [{ line: 1, column: 3 }],
          extensions: {
            code: 'GRAPHQL_VALIDATION_FAILED',
            stacktrace: ['GraphQLError: ...'],
          },
        };

        const salida = formatearErrorGraphQL(formattedError, errorReal, entorno);

        expect(salida.message).toBe(caso.mensajeNativo);
        expect(salida.message).toContain('Did you mean');
        expect(salida.message).toContain(caso.sugerenciaEsperada);
        expect(salida.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
        expect(salida.locations).toEqual([{ line: 1, column: 3 }]);
        expect(JSON.stringify(salida)).not.toContain('stacktrace');
      }
    }
  });

  it('CA-4: formatearErrorGraphQL en production mantiene el mensaje especifico de INTROSPECTION_DISABLED', () => {
    const nodoIntrospeccion = extraerNodoCampo('{ __schema { queryType { name } } }');
    const mensajeApollo =
      'GraphQL introspection is not allowed by Apollo Server, but the query contained __schema or __type.';
    const errorReal = new GraphQLError(mensajeApollo, {
      nodes: nodoIntrospeccion,
      extensions: {
        code: 'GRAPHQL_VALIDATION_FAILED',
        validationErrorCode: 'INTROSPECTION_DISABLED',
      },
    });
    const formattedError: GraphQLFormattedError = {
      message: mensajeApollo,
      locations: [{ line: 1, column: 3 }],
      extensions: {
        code: 'GRAPHQL_VALIDATION_FAILED',
        validationErrorCode: 'INTROSPECTION_DISABLED',
        stacktrace: ['GraphQLError: GraphQL introspection is not allowed...'],
      },
    };

    const salida = formatearErrorGraphQL(formattedError, errorReal, 'production');

    expect(salida.message).toBe(MENSAJE_INTROSPECCION_DESHABILITADA);
    expect(salida.message).toBe('La introspección del esquema está deshabilitada en producción.');
    expect(salida.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
    expect(salida.locations).toEqual([{ line: 1, column: 3 }]);

    const serializado = JSON.stringify(salida);
    expect(serializado).not.toContain('Apollo Server');
    expect(serializado).not.toContain('INTROSPECTION_DISABLED');
    expect(serializado).not.toContain('stacktrace');
    expect(serializado).not.toContain('La consulta GraphQL no es válida.');
  });

  it('CA-4: formatearErrorGraphQL en production conserva el mensaje de un GraphQLError con extensions.codigoSeguridad', () => {
    const nodoCampo = extraerNodoCampo('{ a1: yo { id } a2: yo { id } }');
    const casos: ReadonlyArray<{
      readonly mensaje: string;
      readonly codigoSeguridad: string;
    }> = [
      {
        mensaje: 'La consulta supera el límite máximo de 5 alias permitidos por operación.',
        codigoSeguridad: 'TOO_MANY_REQUESTS',
      },
      {
        mensaje: 'La consulta supera la profundidad máxima permitida.',
        codigoSeguridad: 'BAD_USER_INPUT',
      },
    ];

    for (const caso of casos) {
      const errorReal = new GraphQLError(caso.mensaje, {
        nodes: nodoCampo,
        extensions: {
          code: 'GRAPHQL_VALIDATION_FAILED',
          codigoSeguridad: caso.codigoSeguridad,
        },
      });
      const formattedError: GraphQLFormattedError = {
        message: caso.mensaje,
        locations: [{ line: 1, column: 3 }],
        extensions: {
          code: 'GRAPHQL_VALIDATION_FAILED',
          codigoSeguridad: caso.codigoSeguridad,
          stacktrace: ['GraphQLError: ...'],
        },
      };

      const salida = formatearErrorGraphQL(formattedError, errorReal, 'production');

      expect(salida.message).toBe(caso.mensaje);
      expect(salida.message).not.toBe('La consulta GraphQL no es válida.');
      expect(Object.keys(salida.extensions ?? {})).toEqual(['code']);
      expect(salida.locations).toEqual([{ line: 1, column: 3 }]);
      expect(JSON.stringify(salida)).not.toContain('stacktrace');
      expect(JSON.stringify(salida)).not.toContain('codigoSeguridad');
    }
  });

  it('CA-5: formatearErrorGraphQL reemplaza GRAPHQL_PARSE_FAILED solo en production y lo conserva en development y test', () => {
    const errorParseoReal = crearErrorParseoReal('{ "<script>alert(1)</script>" }');
    const formattedError: GraphQLFormattedError = {
      message: errorParseoReal.message,
      locations: errorParseoReal.locations,
      extensions: {
        code: 'GRAPHQL_PARSE_FAILED',
        stacktrace: ['GraphQLError: Syntax Error...'],
      },
    };

    const salidaProd = formatearErrorGraphQL(formattedError, errorParseoReal, 'production');
    expect(salidaProd.message).toBe(MENSAJE_CONSULTA_INVALIDA);
    expect(salidaProd.message).toBe('La consulta GraphQL no es válida.');
    expect(salidaProd.extensions).toEqual({ code: 'GRAPHQL_PARSE_FAILED' });
    expect(salidaProd.locations).toEqual(errorParseoReal.locations);

    const serializadoProd = JSON.stringify(salidaProd);
    expect(serializadoProd).not.toContain('<script>');
    expect(serializadoProd).not.toContain('Syntax Error');
    expect(serializadoProd).not.toContain('stacktrace');

    for (const entorno of ['development', 'test'] as const) {
      const salidaLocal = formatearErrorGraphQL(formattedError, errorParseoReal, entorno);
      expect(salidaLocal.message).toBe(errorParseoReal.message);
      expect(salidaLocal.message).toContain('Syntax Error');
      expect(salidaLocal.extensions).toEqual({ code: 'GRAPHQL_PARSE_FAILED' });
      expect(salidaLocal.locations).toEqual(errorParseoReal.locations);
      expect(JSON.stringify(salidaLocal)).not.toContain('stacktrace');
    }
  });

  it('CA-6: esErrorCoercionVariable identifica GraphQLError con nodo Kind.VARIABLE_DEFINITION y formatearErrorGraphQL sanea las tres variantes en todos los entornos', () => {
    expect(MENSAJE_VARIABLES_INVALIDAS).toBe(
      'Los datos enviados en las variables de la consulta no son válidos.'
    );

    const docResena =
      'mutation CrearResena($texto: String!, $puntaje: Int!) { crearResena(texto: $texto, puntaje: $puntaje) { id } }';
    const docRol =
      'mutation CambiarRol($usuarioId: ID!, $rol: Rol!) { cambiarRol(usuarioId: $usuarioId, rol: $rol) { id } }';

    const nodoPuntaje = extraerNodoDefinicionVariable(docResena, 1);
    const nodoRol = extraerNodoDefinicionVariable(docRol, 1);
    const nodoCampo = extraerNodoCampo(docResena);

    const errorConVariable = new GraphQLError('Error de variable', {
      nodes: nodoPuntaje,
      extensions: { code: 'BAD_USER_INPUT' },
    });
    const errorConCampo = new GraphQLError('Error de resolver', {
      nodes: nodoCampo,
      extensions: { code: 'BAD_USER_INPUT' },
    });
    const errorSinNodos = new GraphQLError('Error sin nodos', {
      extensions: { code: 'BAD_USER_INPUT' },
    });

    expect(esErrorCoercionVariable(errorConVariable)).toBe(true);
    expect(esErrorCoercionVariable(errorConCampo)).toBe(false);
    expect(esErrorCoercionVariable(errorSinNodos)).toBe(false);
    expect(esErrorCoercionVariable(new Error('No es GraphQLError'))).toBe(false);
    expect(esErrorCoercionVariable({ nodes: [nodoPuntaje] })).toBe(false);
    expect(esErrorCoercionVariable(null)).toBe(false);
    expect(esErrorCoercionVariable(undefined)).toBe(false);

    const variantes: ReadonlyArray<{
      readonly mensajeNativo: string;
      readonly nodo: VariableDefinitionNode;
    }> = [
      {
        mensajeNativo:
          'Variable "$puntaje" got invalid value "<script>alert(1)</script>"; Int cannot represent non-integer value: "<script>alert(1)</script>"',
        nodo: nodoPuntaje,
      },
      {
        mensajeNativo:
          'Variable "$rol" got invalid value "ADMN"; Value "ADMN" does not exist in "Rol" enum. Did you mean the enum value "ADMIN"?',
        nodo: nodoRol,
      },
      {
        mensajeNativo: 'Variable "$puntaje" of required type "Int!" was not provided.',
        nodo: nodoPuntaje,
      },
      {
        mensajeNativo: 'Variable "$puntaje" of non-null type "Int!" must not be null.',
        nodo: nodoPuntaje,
      },
    ];

    for (const entorno of ['development', 'test', 'production'] as const) {
      for (const variante of variantes) {
        const errorReal = new GraphQLError(variante.mensajeNativo, {
          nodes: variante.nodo,
          extensions: { code: 'BAD_USER_INPUT' },
        });
        const formattedError: GraphQLFormattedError = {
          message: variante.mensajeNativo,
          locations: [{ line: 1, column: 40 }],
          extensions: {
            code: 'BAD_USER_INPUT',
            stacktrace: ['UserInputError: ...'],
          },
        };

        const salida = formatearErrorGraphQL(formattedError, errorReal, entorno);

        expect(salida.message).toBe(MENSAJE_VARIABLES_INVALIDAS);
        expect(salida.extensions).toEqual({ code: 'BAD_USER_INPUT' });
        expect(salida.locations).toEqual([{ line: 1, column: 40 }]);

        const serializado = JSON.stringify(salida);
        expect(serializado).not.toContain('<script>');
        expect(serializado).not.toContain('$puntaje');
        expect(serializado).not.toContain('$rol');
        expect(serializado).not.toContain('Did you mean');
        expect(serializado).not.toContain('ADMIN');
        expect(serializado).not.toContain('stacktrace');
      }
    }
  });

  it('CA-7: formatearErrorGraphQL preserva intactos los BAD_USER_INPUT del dominio sin nodo Kind.VARIABLE_DEFINITION en todos los entornos', () => {
    const docResena =
      'mutation CrearResena($texto: String!, $puntaje: Int!) { crearResena(texto: $texto, puntaje: $puntaje) { id } }';
    const nodoCampo = extraerNodoCampo(docResena);

    const casosDominio: ReadonlyArray<{
      readonly mensaje: string;
      readonly errorReal: GraphQLError;
    }> = [
      {
        mensaje: 'El texto de la reseña no puede estar vacío.',
        errorReal: new GraphQLError('El texto de la reseña no puede estar vacío.', {
          nodes: nodoCampo,
          path: ['crearResena'],
          extensions: { code: 'BAD_USER_INPUT' },
        }),
      },
      {
        mensaje: 'El puntaje debe ser un número entero entre 1 y 5.',
        errorReal: new GraphQLError('El puntaje debe ser un número entero entre 1 y 5.', {
          extensions: { code: 'BAD_USER_INPUT' },
        }),
      },
    ];

    for (const entorno of ['development', 'test', 'production'] as const) {
      for (const caso of casosDominio) {
        const formattedError: GraphQLFormattedError = {
          message: caso.mensaje,
          locations: [{ line: 1, column: 58 }],
          path: ['crearResena'],
          extensions: {
            code: 'BAD_USER_INPUT',
            stacktrace: ['GraphQLError: ...'],
          },
        };

        const salida = formatearErrorGraphQL(formattedError, caso.errorReal, entorno);

        expect(salida.message).toBe(caso.mensaje);
        expect(salida.message).not.toBe(
          'Los datos enviados en las variables de la consulta no son válidos.'
        );
        expect(salida.extensions).toEqual({ code: 'BAD_USER_INPUT' });
        expect(salida.locations).toEqual([{ line: 1, column: 58 }]);
        expect(salida.path).toEqual(['crearResena']);
        expect(JSON.stringify(salida)).not.toContain('stacktrace');
      }
    }
  });
});
