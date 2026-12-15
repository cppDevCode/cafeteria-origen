import { HeaderMap, type HTTPGraphQLResponse } from '@apollo/server';
import { describe, expect, it, vi } from 'vitest';

import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import {
  MENSAJE_BATCHING_DESHABILITADO,
  MENSAJE_CSRF_BLOQUEADO,
} from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';

interface RespuestaGraphQLHttp {
  readonly data?: Record<string, unknown> | null;
  readonly errors?: ReadonlyArray<{
    readonly message: string;
    readonly extensions?: {
      readonly code?: string;
    };
  }>;
}

function crearContextoVacio(): ContextoGraphQL {
  return {
    usuario: null,
    loaders: crearLoaders(),
  };
}

function parsearRespuestaHttp(respuesta: HTTPGraphQLResponse): RespuestaGraphQLHttp {
  expect(respuesta.body.kind).toBe('complete');
  if (respuesta.body.kind !== 'complete') {
    throw new Error('Se esperaba respuesta HTTP completa.');
  }
  return JSON.parse(respuesta.body.string) as RespuestaGraphQLHttp;
}

describe('006 — Nivel Servidor Apollo: Falla #29 (allowBatchedHttpRequests) y Falla #8 TP4 (csrfPrevention)', () => {
  it('CA-4: executeHTTPGraphQLRequest rechaza arreglos de operaciones (batching) con BAD_USER_INPUT sin ejecutar resolvers', async () => {
    const espiaYo = vi.fn(() => null);
    const servidor = crearServidorApollo({
      Query: {
        yo: espiaYo,
      },
    });
    await servidor.start();

    try {
      const respuesta = await servidor.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'POST',
          headers: new HeaderMap([['content-type', 'application/json']]),
          search: '',
          body: [
            { query: 'query Uno { yo { id } }' },
            { query: 'query Dos { yo { id } }' },
          ],
        },
        context: async () => crearContextoVacio(),
      });

      expect(respuesta.status).toBe(400);
      expect(espiaYo).not.toHaveBeenCalled();

      const cuerpo = parsearRespuestaHttp(respuesta);
      expect(cuerpo.data).toBeUndefined();
      expect(cuerpo.errors).toBeDefined();
      expect(cuerpo.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(cuerpo.errors?.[0]?.message).toBe(MENSAJE_BATCHING_DESHABILITADO);

      const texto = JSON.stringify(cuerpo);
      expect(texto).not.toContain('Operation batching');
      expect(texto).not.toContain('stacktrace');
    } finally {
      await servidor.stop();
    }
  });

  it('CA-4: executeHTTPGraphQLRequest bloquea POST text/plain y GET sin preflight mediante csrfPrevention con BAD_REQUEST', async () => {
    const espiaYo = vi.fn(() => null);
    const servidor = crearServidorApollo({
      Query: {
        yo: espiaYo,
      },
    });
    await servidor.start();

    try {
      const respuestaPostSimple = await servidor.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'POST',
          headers: new HeaderMap([['content-type', 'text/plain']]),
          search: '',
          body: { query: 'query BloqueadoPost { yo { id } }' },
        },
        context: async () => crearContextoVacio(),
      });

      expect(respuestaPostSimple.status).toBe(400);
      expect(espiaYo).not.toHaveBeenCalled();
      const cuerpoPost = parsearRespuestaHttp(respuestaPostSimple);
      expect(cuerpoPost.errors?.[0]?.extensions?.code).toBe('BAD_REQUEST');
      expect(cuerpoPost.errors?.[0]?.message).toBe(MENSAJE_CSRF_BLOQUEADO);
      expect(JSON.stringify(cuerpoPost)).not.toContain('Cross-Site Request Forgery');
      expect(JSON.stringify(cuerpoPost)).not.toContain('stacktrace');

      const respuestaGetSinPreflight = await servidor.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'GET',
          headers: new HeaderMap(),
          search: '?query=%7Byo%7Bid%7D%7D',
          body: undefined,
        },
        context: async () => crearContextoVacio(),
      });

      expect(respuestaGetSinPreflight.status).toBe(400);
      expect(espiaYo).not.toHaveBeenCalled();
      const cuerpoGet = parsearRespuestaHttp(respuestaGetSinPreflight);
      expect(cuerpoGet.errors?.[0]?.extensions?.code).toBe('BAD_REQUEST');
      expect(cuerpoGet.errors?.[0]?.message).toBe(MENSAJE_CSRF_BLOQUEADO);
      expect(JSON.stringify(cuerpoGet)).not.toContain('Cross-Site Request Forgery');
      expect(JSON.stringify(cuerpoGet)).not.toContain('stacktrace');
    } finally {
      await servidor.stop();
    }
  });

  it('CA-5: executeHTTPGraphQLRequest ejecuta operaciones individuales con application/json o GET con Apollo-Require-Preflight', async () => {
    const espiaYo = vi.fn(() => null);
    const servidor = crearServidorApollo({
      Query: {
        yo: espiaYo,
      },
    });
    await servidor.start();

    try {
      const respuestaPost = await servidor.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'POST',
          headers: new HeaderMap([['content-type', 'application/json']]),
          search: '',
          body: { query: 'query Unica { __typename yo { id } }' },
        },
        context: async () => crearContextoVacio(),
      });

      expect(respuestaPost.status ?? 200).toBe(200);
      const cuerpoPost = parsearRespuestaHttp(respuestaPost);
      expect(cuerpoPost.errors).toBeUndefined();
      expect(cuerpoPost.data).toEqual({
        __typename: 'Query',
        yo: null,
      });
      expect(espiaYo).toHaveBeenCalledTimes(1);

      const respuestaGet = await servidor.executeHTTPGraphQLRequest({
        httpGraphQLRequest: {
          method: 'GET',
          headers: new HeaderMap([['apollo-require-preflight', 'true']]),
          search: '?query=query%20LeerYo%20%7B%20__typename%20yo%20%7B%20id%20%7D%20%7D',
          body: undefined,
        },
        context: async () => crearContextoVacio(),
      });

      expect(respuestaGet.status ?? 200).toBe(200);
      const cuerpoGet = parsearRespuestaHttp(respuestaGet);
      expect(cuerpoGet.errors).toBeUndefined();
      expect(cuerpoGet.data).toEqual({
        __typename: 'Query',
        yo: null,
      });
    } finally {
      await servidor.stop();
    }
  });
});
