import { describe, expect, it } from 'vitest';

import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import type { UsuarioSesion } from '../../src/tipos';

const MENSAJE_CONSULTA_INVALIDA = 'La consulta GraphQL no es válida.';
const MENSAJE_VARIABLES_INVALIDAS =
  'Los datos enviados en las variables de la consulta no son válidos.';
const MENSAJE_INTROSPECCION_DESHABILITADA =
  'La introspección del esquema está deshabilitada en producción.';

const MUTACION_CREAR_RESENA = `
  mutation CrearResena($texto: String!, $puntaje: Int!) {
    crearResena(texto: $texto, puntaje: $puntaje) {
      id
      autor
      texto
      puntaje
      creadaEn
    }
  }
`;

const MUTACION_CAMBIAR_ROL = `
  mutation CambiarRol($usuarioId: ID!, $rol: Rol!) {
    cambiarRol(usuarioId: $usuarioId, rol: $rol) {
      id
    }
  }
`;

const QUERY_PRODUCTOS_CON_FILTRO = `
  query ListarProductos($filtro: FiltroProductos) {
    productos(filtro: $filtro) {
      id
    }
  }
`;

function construirContexto(usuario: ContextoGraphQL['usuario'] = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

function usuarioAutenticado(): UsuarioSesion {
  return {
    id: 10,
    username: 'valentina',
    rol: 'cliente',
    nombre: 'Valentina',
  };
}

describe('019 — Nivel Resolvers: Falla #31 (sugerencias del esquema y coerción de variables en executeOperation)', () => {
  it('CA-1: executeOperation en production oculta sugerencias Did you mean y nombres de campos ante usuarioss y cambiarRool', async () => {
    const servidorProd = crearServidorApollo(undefined, { entorno: 'production' });

    const consultasInvalidas = [
      '{ usuarioss { id } }',
      'mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }',
      'mutation { crearResena(texto: "Muy bueno", puntaje: "<script>alert(1)</script>") { id } }',
    ];

    for (const query of consultasInvalidas) {
      const respuesta = await servidorProd.executeOperation(
        { query },
        { contextValue: construirContexto(null) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.data).toBeUndefined();
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
        expect(primerError?.locations).toBeDefined();
        expect(primerError?.locations?.length).toBeGreaterThan(0);
        expect(primerError?.message).toBe(MENSAJE_CONSULTA_INVALIDA);

        const serializado = JSON.stringify(respuesta.body.singleResult);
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
    }
  });

  it('CA-3: executeOperation en development y test conserva las sugerencias Did you mean ante campos mal escritos', async () => {
    const casos: ReadonlyArray<{ readonly query: string; readonly sugerencia: string }> = [
      { query: '{ usuarioss { id } }', sugerencia: 'usuarios' },
      {
        query: 'mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }',
        sugerencia: 'cambiarRol',
      },
    ];

    for (const entorno of ['development', 'test'] as const) {
      const servidorLocal = crearServidorApollo(undefined, { entorno });

      for (const caso of casos) {
        const respuesta = await servidorLocal.executeOperation(
          { query: caso.query },
          { contextValue: construirContexto(null) }
        );

        expect(respuesta.body.kind).toBe('single');
        if (respuesta.body.kind === 'single') {
          expect(respuesta.body.singleResult.data).toBeUndefined();
          const primerError = respuesta.body.singleResult.errors?.[0];
          expect(primerError).toBeDefined();
          expect(primerError?.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
          expect(primerError?.message).toContain('Did you mean');
          expect(primerError?.message).toContain(caso.sugerencia);
        }
      }
    }
  });

  it('CA-4: executeOperation en production sigue rechazando __schema y __type con el mensaje de introspeccion deshabilitada', async () => {
    const servidorProd = crearServidorApollo(undefined, { entorno: 'production' });

    const consultasIntrospeccion = [
      'query { __schema { queryType { name } } }',
      'query { __type(name: "Mutation") { name fields { name } } }',
    ];

    for (const query of consultasIntrospeccion) {
      const respuesta = await servidorProd.executeOperation(
        { query },
        { contextValue: construirContexto(null) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.data).toBeUndefined();
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
        expect(primerError?.locations).toBeDefined();
        expect(primerError?.message).toBe(MENSAJE_INTROSPECCION_DESHABILITADA);

        const serializado = JSON.stringify(respuesta.body.singleResult);
        expect(serializado).not.toContain('Apollo Server');
        expect(serializado).not.toContain('stacktrace');
        expect(serializado).not.toContain(MENSAJE_CONSULTA_INVALIDA);
      }
    }
  });

  it('CA-5: executeOperation en production sanea errores GRAPHQL_PARSE_FAILED con HTML y en development conserva Syntax Error', async () => {
    const documentoInvalido = '{ "<script>alert(1)</script>" }';

    const servidorProd = crearServidorApollo(undefined, { entorno: 'production' });
    const resProd = await servidorProd.executeOperation(
      { query: documentoInvalido },
      { contextValue: construirContexto(null) }
    );

    expect(resProd.body.kind).toBe('single');
    if (resProd.body.kind === 'single') {
      expect(resProd.body.singleResult.data).toBeUndefined();
      const primerError = resProd.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions).toEqual({ code: 'GRAPHQL_PARSE_FAILED' });
      expect(primerError?.locations).toBeDefined();
      expect(primerError?.message).toBe(MENSAJE_CONSULTA_INVALIDA);

      const serializado = JSON.stringify(resProd.body.singleResult);
      expect(serializado).not.toMatch(/<script/i);
      expect(serializado).not.toContain('Syntax Error');
      expect(serializado).not.toContain('stacktrace');
    }

    for (const entorno of ['development', 'test'] as const) {
      const servidorLocal = crearServidorApollo(undefined, { entorno });
      const resLocal = await servidorLocal.executeOperation(
        { query: documentoInvalido },
        { contextValue: construirContexto(null) }
      );

      expect(resLocal.body.kind).toBe('single');
      if (resLocal.body.kind === 'single') {
        const primerError = resLocal.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions).toEqual({ code: 'GRAPHQL_PARSE_FAILED' });
        expect(primerError?.message).toContain('Syntax Error');
      }
    }
  });

  it('CA-6: executeOperation en production, development y test sanea coercion de variables con HTML, decimal, faltante y null sin reflejar la entrada', async () => {
    const casosCoercion: ReadonlyArray<{
      readonly query: string;
      readonly variables: Record<string, unknown>;
    }> = [
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Excelente café', puntaje: '<script>alert(1)</script>' },
      },
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Excelente café', puntaje: 4.5 },
      },
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Excelente café' },
      },
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Excelente café', puntaje: null },
      },
      {
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: '1', rol: 'ADMN' },
      },
      {
        query: QUERY_PRODUCTOS_CON_FILTRO,
        variables: { filtro: { tipoo: 'EXPRESO' } },
      },
    ];

    for (const entorno of ['production', 'development', 'test'] as const) {
      const servidor = crearServidorApollo(undefined, { entorno });

      for (const caso of casosCoercion) {
        const respuesta = await servidor.executeOperation(
          { query: caso.query, variables: caso.variables },
          { contextValue: construirContexto(usuarioAutenticado()) }
        );

        expect(respuesta.body.kind).toBe('single');
        if (respuesta.body.kind === 'single') {
          expect(respuesta.body.singleResult.data).toBeUndefined();
          const primerError = respuesta.body.singleResult.errors?.[0];
          expect(primerError).toBeDefined();
          expect(primerError?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
          expect(primerError?.locations).toBeDefined();
          expect(primerError?.locations?.length).toBeGreaterThan(0);
          expect(primerError?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);

          const serializado = JSON.stringify(respuesta.body.singleResult);
          expect(serializado).not.toMatch(/<script/i);
          expect(serializado).not.toContain('4.5');
          expect(serializado).not.toContain('ADMN');
          expect(serializado).not.toContain('ADMIN');
          expect(serializado).not.toContain('tipoo');
          expect(serializado).not.toContain('$puntaje');
          expect(serializado).not.toContain('$rol');
          expect(serializado).not.toContain('$filtro');
          expect(serializado).not.toContain('Did you mean');
          expect(serializado).not.toContain('stacktrace');
        }
      }
    }
  });

  it('CA-7: executeOperation preserva el mensaje en castellano de validarConZod en crearResena en production y test', async () => {
    const casosDominio: ReadonlyArray<{
      readonly variables: Record<string, unknown>;
      readonly mensajeEsperado: string;
    }> = [
      {
        variables: { texto: '', puntaje: 5 },
        mensajeEsperado: 'El texto de la reseña no puede estar vacío.',
      },
      {
        variables: { texto: 'Muy buen café', puntaje: 0 },
        mensajeEsperado: 'El puntaje debe ser un número entero entre 1 y 5.',
      },
    ];

    for (const entorno of ['production', 'test'] as const) {
      const servidor = crearServidorApollo(undefined, { entorno });

      for (const caso of casosDominio) {
        const respuesta = await servidor.executeOperation(
          {
            query: MUTACION_CREAR_RESENA,
            variables: caso.variables,
          },
          { contextValue: construirContexto(usuarioAutenticado()) }
        );

        expect(respuesta.body.kind).toBe('single');
        if (respuesta.body.kind === 'single') {
          const primerError = respuesta.body.singleResult.errors?.[0];
          expect(primerError).toBeDefined();
          expect(primerError?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
          expect(primerError?.message).toBe(caso.mensajeEsperado);
          expect(primerError?.message).not.toBe(MENSAJE_VARIABLES_INVALIDAS);
          expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('stacktrace');
        }
      }
    }
  });
});
