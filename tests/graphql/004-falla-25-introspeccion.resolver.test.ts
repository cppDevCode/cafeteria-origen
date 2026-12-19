import { describe, expect, it } from 'vitest';

import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';

const MENSAJE_ESPERADO = 'La introspección del esquema está deshabilitada en producción.';

function construirContexto(usuario: ContextoGraphQL['usuario'] = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

describe('004 — Nivel Resolvers: Falla #25 (control de introspección por entorno en executeOperation)', () => {
  it('CA-1: executeOperation en production rechaza __schema directo o con alias con GRAPHQL_VALIDATION_FAILED', async () => {
    const servidorProd = crearServidorApollo(undefined, { entorno: 'production' });

    const consultasSchema = [
      'query IntrospeccionDirecta { __schema { queryType { name } mutationType { fields { name } } } }',
      'query IntrospeccionConAlias { esquemaOculto: __schema { types { name } } }',
    ];

    for (const query of consultasSchema) {
      const respuesta = await servidorProd.executeOperation(
        { query },
        {
          contextValue: construirContexto({
            id: 1,
            username: 'admin',
            rol: 'admin',
            nombre: 'Admin',
          }),
        }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.data).toBeUndefined();
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions?.code).toBe('GRAPHQL_VALIDATION_FAILED');
        expect(primerError?.message).toBe(MENSAJE_ESPERADO);
        expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('Apollo Server');
      }
    }
  });

  it('CA-2: executeOperation en production rechaza __type con GRAPHQL_VALIDATION_FAILED', async () => {
    const servidorProd = crearServidorApollo(undefined, { entorno: 'production' });

    const respuesta = await servidorProd.executeOperation(
      {
        query:
          'query InspeccionarMutaciones { mutaciones: __type(name: "Mutation") { name fields { name } } }',
      },
      { contextValue: construirContexto(null) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.data).toBeUndefined();
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError?.extensions?.code).toBe('GRAPHQL_VALIDATION_FAILED');
      expect(primerError?.message).toBe(MENSAJE_ESPERADO);
      expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('cambiarRol');
      expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('probarConexion');
    }
  });

  it('CA-4: executeOperation en production permite consultas de negocio y metacampo __typename', async () => {
    const servidorProd = crearServidorApollo(undefined, { entorno: 'production' });

    const respuesta = await servidorProd.executeOperation(
      {
        query: 'query EstadoActual { __typename yo { __typename id usuario rol } }',
      },
      {
        contextValue: construirContexto({
          id: 3,
          username: 'barista',
          rol: 'barista',
          nombre: 'Barista',
        }),
      }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.errors).toBeUndefined();
      expect(respuesta.body.singleResult.data).toEqual({
        __typename: 'Query',
        yo: {
          __typename: 'Usuario',
          id: '3',
          usuario: 'barista',
          rol: 'BARISTA',
        },
      });
    }
  });

  it('CA-5: executeOperation en development y test permite introspeccion de __schema y __type', async () => {
    for (const entorno of ['development', 'test'] as const) {
      const servidorLocal = crearServidorApollo(undefined, { entorno });

      const respuesta = await servidorLocal.executeOperation(
        {
          query: `
            query IntrospeccionLocal {
              __schema {
                queryType { name }
                mutationType { name }
              }
              __type(name: "Usuario") {
                name
              }
            }
          `,
        },
        { contextValue: construirContexto(null) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.errors).toBeUndefined();
        expect(respuesta.body.singleResult.data).toEqual({
          __schema: {
            queryType: { name: 'Query' },
            mutationType: { name: 'Mutation' },
          },
          __type: {
            name: 'Usuario',
          },
        });
      }
    }
  });
});
