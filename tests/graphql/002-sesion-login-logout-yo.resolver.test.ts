import bcrypt from 'bcryptjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import type { Rol } from '../../src/tipos';

const CLAVE_PRUEBA = 'Clave_Resolver_002!';

const MUTACION_LOGIN = `
  mutation IniciarSesion($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

const MUTACION_LOGOUT = `
  mutation CerrarSesion {
    logout
  }
`;

const QUERY_YO = `
  query ConsultarYo {
    yo {
      id
      usuario
      rol
    }
  }
`;

function construirContexto(usuario: ContextoGraphQL['usuario'] = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

describe('002 — Nivel Resolvers: executeOperation para Mutation.login, Mutation.logout y Query.yo', () => {
  const usuariosSembrados: ReadonlyArray<{ username: string; rol: Rol; esperado: string }> = [
    { username: 'gql_res_admin', rol: 'admin', esperado: 'ADMIN' },
    { username: 'gql_res_barista', rol: 'barista', esperado: 'BARISTA' },
    { username: 'gql_res_mozo', rol: 'mozo', esperado: 'MOZO' },
    { username: 'gql_res_cliente', rol: 'cliente', esperado: 'CLIENTE' },
  ];

  beforeAll(async () => {
    const hash = await bcrypt.hash(CLAVE_PRUEBA, 12);
    for (const u of usuariosSembrados) {
      await db.query(
        `INSERT INTO usuarios (username, password, rol, nombre)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, rol = EXCLUDED.rol`,
        [u.username, hash, u.rol, u.username]
      );
    }
  });

  afterAll(async () => {
    await db.query("DELETE FROM usuarios WHERE username LIKE 'gql_res_%'");
  });

  it('CA-1: Mutation.login autentica credenciales validas en los cuatro roles devolviendo Usuario tipado', async () => {
    const servidor = crearServidorApollo();

    for (const caso of usuariosSembrados) {
      const respuesta = await servidor.executeOperation(
        {
          query: MUTACION_LOGIN,
          variables: { usuario: caso.username, contrasena: CLAVE_PRUEBA },
        },
        { contextValue: construirContexto(null) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.errors).toBeUndefined();
        expect(respuesta.body.singleResult.data).toEqual({
          login: {
            id: expect.any(String),
            usuario: caso.username,
            rol: caso.esperado,
          },
        });
      }
    }
  });

  it('CA-2: Mutation.login devuelve UNAUTHENTICATED con el mismo mensaje generico ante usuario inexistente o contrasena erronea', async () => {
    const servidor = crearServidorApollo();

    const respInexistente = await servidor.executeOperation(
      {
        query: MUTACION_LOGIN,
        variables: { usuario: 'usuario_inexistente_002', contrasena: 'cualquiera' },
      },
      { contextValue: construirContexto(null) }
    );

    const respClaveErronea = await servidor.executeOperation(
      {
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_res_barista', contrasena: 'clave_incorrecta' },
      },
      { contextValue: construirContexto(null) }
    );

    expect(respInexistente.body.kind).toBe('single');
    expect(respClaveErronea.body.kind).toBe('single');

    if (respInexistente.body.kind === 'single' && respClaveErronea.body.kind === 'single') {
      const errInexistente = respInexistente.body.singleResult.errors?.[0];
      const errClave = respClaveErronea.body.singleResult.errors?.[0];

      expect(errInexistente?.extensions?.code).toBe('UNAUTHENTICATED');
      expect(errClave?.extensions?.code).toBe('UNAUTHENTICATED');
      expect(errInexistente?.message).toBe('Usuario o contraseña incorrectos.');
      expect(errClave?.message).toBe(errInexistente?.message);
    }
  });

  it('CA-3: Mutation.login rechaza entradas vacias o de solo espacios con BAD_USER_INPUT antes de autenticar', async () => {
    const servidor = crearServidorApollo();

    for (const variables of [
      { usuario: '', contrasena: CLAVE_PRUEBA },
      { usuario: '   ', contrasena: CLAVE_PRUEBA },
      { usuario: 'gql_res_admin', contrasena: '' },
    ]) {
      const respuesta = await servidor.executeOperation(
        { query: MUTACION_LOGIN, variables },
        { contextValue: construirContexto(null) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        const error = respuesta.body.singleResult.errors?.[0];
        expect(error?.extensions?.code).toBe('BAD_USER_INPUT');
        expect(error?.message).toBe('Debés ingresar usuario y contraseña.');
      }
    }
  });

  it('CA-4: Mutation.login rechaza entradas que superan la longitud maxima con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respUsuarioLargo = await servidor.executeOperation(
      {
        query: MUTACION_LOGIN,
        variables: { usuario: 'u'.repeat(101), contrasena: 'clave' },
      },
      { contextValue: construirContexto(null) }
    );

    const respClaveLarga = await servidor.executeOperation(
      {
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_res_admin', contrasena: 'c'.repeat(201) },
      },
      { contextValue: construirContexto(null) }
    );

    if (respUsuarioLargo.body.kind === 'single' && respClaveLarga.body.kind === 'single') {
      expect(respUsuarioLargo.body.singleResult.errors?.[0]?.extensions?.code).toBe(
        'BAD_USER_INPUT'
      );
      expect(respUsuarioLargo.body.singleResult.errors?.[0]?.message).toBe(
        'El usuario no puede superar los 100 caracteres.'
      );

      expect(respClaveLarga.body.singleResult.errors?.[0]?.extensions?.code).toBe(
        'BAD_USER_INPUT'
      );
      expect(respClaveLarga.body.singleResult.errors?.[0]?.message).toBe(
        'La contraseña no puede superar los 200 caracteres.'
      );
    }
  });

  it('CA-5: Query.yo devuelve el usuario actual para sesion activa y CA-6 devuelve null para anonimo', async () => {
    const servidor = crearServidorApollo();

    const respActiva = await servidor.executeOperation(
      { query: QUERY_YO },
      {
        contextValue: construirContexto({
          id: 99,
          username: 'gql_res_mozo',
          rol: 'mozo',
          nombre: 'Mozo',
        }),
      }
    );

    const respAnonima = await servidor.executeOperation(
      { query: QUERY_YO },
      { contextValue: construirContexto(null) }
    );

    if (respActiva.body.kind === 'single' && respAnonima.body.kind === 'single') {
      expect(respActiva.body.singleResult.errors).toBeUndefined();
      expect(respActiva.body.singleResult.data).toEqual({
        yo: { id: '99', usuario: 'gql_res_mozo', rol: 'MOZO' },
      });

      expect(respAnonima.body.singleResult.errors).toBeUndefined();
      expect(respAnonima.body.singleResult.data).toEqual({ yo: null });
    }
  });

  it('CA-7: Mutation.logout devuelve true de forma idempotente con o sin sesion activa', async () => {
    const servidor = crearServidorApollo();

    const respConSesion = await servidor.executeOperation(
      { query: MUTACION_LOGOUT },
      {
        contextValue: construirContexto({
          id: 1,
          username: 'gql_res_admin',
          rol: 'admin',
          nombre: 'Admin',
        }),
      }
    );

    const respSinSesion = await servidor.executeOperation(
      { query: MUTACION_LOGOUT },
      { contextValue: construirContexto(null) }
    );

    if (respConSesion.body.kind === 'single' && respSinSesion.body.kind === 'single') {
      expect(respConSesion.body.singleResult.errors).toBeUndefined();
      expect(respConSesion.body.singleResult.data).toEqual({ logout: true });

      expect(respSinSesion.body.singleResult.errors).toBeUndefined();
      expect(respSinSesion.body.singleResult.data).toEqual({ logout: true });
    }
  });
});
