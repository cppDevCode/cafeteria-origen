import type { GraphQLFormattedError } from 'graphql';
import { describe, expect, it } from 'vitest';

import {
  esEntornoProduccion,
  formatearErrorGraphQL,
  MENSAJE_INTROSPECCION_DESHABILITADA,
} from '../../src/graphql/seguridad';

describe('004 — Nivel Unitario: Falla #25 (entorno de producción y sanitización de introspección)', () => {
  it('CA-1: esEntornoProduccion identifica estrictamente production frente a development, test o indefinido', () => {
    expect(esEntornoProduccion('production')).toBe(true);
    expect(esEntornoProduccion('development')).toBe(false);
    expect(esEntornoProduccion('test')).toBe(false);
    expect(esEntornoProduccion('PRODUCTION')).toBe(false);
    expect(esEntornoProduccion('')).toBe(false);

    const original = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      expect(esEntornoProduccion()).toBe(true);

      process.env.NODE_ENV = 'test';
      expect(esEntornoProduccion()).toBe(false);

      delete process.env.NODE_ENV;
      expect(esEntornoProduccion()).toBe(false);
    } finally {
      process.env.NODE_ENV = original;
    }
  });

  it('CA-1: formatearErrorGraphQL traduce INTROSPECTION_DISABLED al castellano sin filtrar Apollo Server ni stacktrace', () => {
    const errorNativoApollo: GraphQLFormattedError = {
      message:
        'GraphQL introspection is not allowed by Apollo Server, but the query contained __schema or __type. To enable introspection, pass introspection: true to ApolloServer in production',
      locations: [{ line: 1, column: 3 }],
      extensions: {
        code: 'GRAPHQL_VALIDATION_FAILED',
        validationErrorCode: 'INTROSPECTION_DISABLED',
        stacktrace: ['GraphQLError: GraphQL introspection is not allowed...'],
      },
    };

    const salida = formatearErrorGraphQL(errorNativoApollo, new Error(errorNativoApollo.message));

    expect(salida.message).toBe(MENSAJE_INTROSPECCION_DESHABILITADA);
    expect(salida.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
    expect(salida.locations).toEqual([{ line: 1, column: 3 }]);

    const serializado = JSON.stringify(salida);
    expect(serializado).not.toContain('Apollo Server');
    expect(serializado).not.toContain('ApolloServer');
    expect(serializado).not.toContain('stacktrace');
    expect(serializado).not.toContain('INTROSPECTION_DISABLED');
  });
});
