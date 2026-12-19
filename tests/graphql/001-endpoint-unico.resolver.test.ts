import { describe, expect, it } from 'vitest';

import type { ContextoGraphQL } from '../../src/graphql/contexto';
import {
  errorDemasiadasPeticiones,
  errorEntradaInvalida,
  errorNoAutenticado,
  errorNoEncontrado,
  errorProhibido,
} from '../../src/graphql/errores';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';

function construirContexto(usuario: ContextoGraphQL['usuario'] = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

describe('001 — Nivel Resolvers: executeOperation, esquema SDL y códigos de error', () => {
  it('CA-1: executeOperation resuelve consulta valida sobre el esquema tipado', async () => {
    const servidor = crearServidorApollo();

    const respuestaAnonima = await servidor.executeOperation(
      { query: 'query VerificarEsquema { __typename yo { id usuario rol } }' },
      { contextValue: construirContexto(null) }
    );

    expect(respuestaAnonima.body.kind).toBe('single');
    if (respuestaAnonima.body.kind === 'single') {
      expect(respuestaAnonima.body.singleResult.errors).toBeUndefined();
      expect(respuestaAnonima.body.singleResult.data).toEqual({
        __typename: 'Query',
        yo: null,
      });
    }

    const respuestaBarista = await servidor.executeOperation(
      { query: 'query ConsultarSesionActiva { yo { id usuario rol } }' },
      {
        contextValue: construirContexto({
          id: 5,
          username: 'barista',
          rol: 'barista',
          nombre: 'Barista',
        }),
      }
    );

    expect(respuestaBarista.body.kind).toBe('single');
    if (respuestaBarista.body.kind === 'single') {
      expect(respuestaBarista.body.singleResult.errors).toBeUndefined();
      expect(respuestaBarista.body.singleResult.data).toEqual({
        yo: {
          id: '5',
          usuario: 'barista',
          rol: 'BARISTA',
        },
      });
    }
  });

  it('CA-4: executeOperation preserva extensions.code de errores controlados sin degradarlos a INTERNAL_SERVER_ERROR', async () => {
    const casos = [
      {
        codigo: 'BAD_USER_INPUT',
        mensaje: 'La cantidad debe estar entre 1 y 20.',
        fabrica: () => errorEntradaInvalida('La cantidad debe estar entre 1 y 20.'),
      },
      {
        codigo: 'NOT_FOUND',
        mensaje: 'El pedido solicitado no existe.',
        fabrica: () => errorNoEncontrado('El pedido solicitado no existe.'),
      },
      {
        codigo: 'UNAUTHENTICATED',
        mensaje: 'Necesitás iniciar sesión para realizar esta operación.',
        fabrica: () => errorNoAutenticado(),
      },
      {
        codigo: 'FORBIDDEN',
        mensaje: 'No tenés permisos para realizar esta operación.',
        fabrica: () => errorProhibido(),
      },
      {
        codigo: 'TOO_MANY_REQUESTS',
        mensaje: 'Demasiadas solicitudes. Intentá nuevamente más tarde.',
        fabrica: () => errorDemasiadasPeticiones(),
      },
    ] as const;

    for (const caso of casos) {
      const servidor = crearServidorApollo({
        Query: {
          producto: () => {
            throw caso.fabrica();
          },
        },
      });

      const respuesta = await servidor.executeOperation(
        {
          query: 'query ProbarErrorControlado($id: ID!) { producto(id: $id) { id } }',
          variables: { id: '1' },
        },
        { contextValue: construirContexto(null) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.message).toBe(caso.mensaje);
        expect(primerError?.extensions?.code).toBe(caso.codigo);
        expect(primerError?.extensions?.code).not.toBe('INTERNAL_SERVER_ERROR');
      }
    }
  });

  it('CA-5: executeOperation enmascara excepciones inesperadas sin filtrar stack ni SQL', async () => {
    const servidor = crearServidorApollo({
      Query: {
        producto: () => {
          throw new Error('SELECT password FROM usuarios WHERE username = $1 -- fallo interno pg');
        },
      },
    });

    const respuesta = await servidor.executeOperation(
      { query: 'query FallaInesperada { producto(id: "1") { id } }' },
      { contextValue: construirContexto(null) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.message).toBe('Ocurrió un error interno.');
      expect(primerError?.extensions).toEqual({ code: 'INTERNAL_SERVER_ERROR' });
      expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('SELECT password');
      expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('stacktrace');
    }
  });
});
