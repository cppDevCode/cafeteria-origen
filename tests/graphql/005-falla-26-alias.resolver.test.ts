import bcrypt from 'bcryptjs';
import express, { type Request } from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import {
  MENSAJE_DEMASIADOS_INTENTOS_LOGIN,
  reiniciarRateLimitLogin,
} from '../../src/graphql/rate-limit';
import { MENSAJE_LIMITE_ALIAS } from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';
import * as usuariosService from '../../src/services/usuarios.service';

const CLAVE_RESOLVER = 'Clave_F26_Resolver_2026!';

const MUTACION_LOGIN = `
  mutation LoginResolverF26($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

function crearRequestConIp(ip: string): Request {
  const req: Request = Object.create(express.request);
  Object.defineProperty(req, 'ip', {
    value: ip,
    configurable: true,
    enumerable: true,
  });
  return req;
}

function construirContexto(
  ip = '10.50.0.1',
  usuario: ContextoGraphQL['usuario'] = null
): ContextoGraphQL {
  return {
    req: crearRequestConIp(ip),
    usuario,
    loaders: crearLoaders(),
  };
}

describe('005 — Nivel Resolvers: Falla #26 (limiteDeAlias y rate limit por intento en executeOperation)', () => {
  beforeAll(async () => {
    const hash = await bcrypt.hash(CLAVE_RESOLVER, 12);
    await db.query(
      `INSERT INTO usuarios (username, password, rol, nombre)
       VALUES ('gql_f26_victima', $1, 'barista', 'Victima F26'),
              ('gql_f26_aux', $1, 'cliente', 'Auxiliar F26'),
              ('gql_f26_otro', $1, 'mozo', 'Otro F26')
       ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, rol = EXCLUDED.rol`,
      [hash]
    );
  });

  beforeEach(() => {
    reiniciarRateLimitLogin();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    reiniciarRateLimitLogin();
  });

  afterAll(async () => {
    await db.query("DELETE FROM usuarios WHERE username LIKE 'gql_f26_%'");
  });

  it('CA-1: executeOperation rechaza mutacion con 6 alias login con BAD_USER_INPUT sin invocar autenticacion', async () => {
    const servidor = crearServidorApollo();
    const espiaAutenticar = vi.spyOn(usuariosService, 'autenticar');

    const respuesta = await servidor.executeOperation(
      {
        query: `
          mutation AtaqueSeisAlias {
            a1: login(usuario: "gql_f26_victima", contrasena: "x1") { id }
            a2: login(usuario: "gql_f26_victima", contrasena: "x2") { id }
            a3: login(usuario: "gql_f26_victima", contrasena: "x3") { id }
            a4: login(usuario: "gql_f26_victima", contrasena: "x4") { id }
            a5: login(usuario: "gql_f26_victima", contrasena: "x5") { id }
            a6: login(usuario: "gql_f26_victima", contrasena: "x6") { id }
          }
        `,
      },
      { contextValue: construirContexto('10.50.0.10') }
    );

    expect(espiaAutenticar).not.toHaveBeenCalled();
    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.data).toBeUndefined();
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe(MENSAJE_LIMITE_ALIAS);
      expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('codigoSeguridad');
      expect(JSON.stringify(respuesta.body.singleResult)).not.toContain('stacktrace');
    }
  });

  it('CA-2: executeOperation rechaza 6 alias repartidos en fragmentos con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();
    const espiaAutenticar = vi.spyOn(usuariosService, 'autenticar');

    const consultaConFragmentos = `
      fragment BloqueLogin on Mutation {
        a1: login(usuario: "gql_f26_victima", contrasena: "x1") { id }
        a2: login(usuario: "gql_f26_victima", contrasena: "x2") { id }
        a3: login(usuario: "gql_f26_victima", contrasena: "x3") { id }
      }
      mutation AtaqueConFragmentos {
        ...BloqueLogin
        ... on Mutation {
          a4: login(usuario: "gql_f26_victima", contrasena: "x4") { id }
          a5: login(usuario: "gql_f26_victima", contrasena: "x5") { id }
          a6: login(usuario: "gql_f26_victima", contrasena: "x6") { id }
        }
      }
    `;

    const respuesta = await servidor.executeOperation(
      { query: consultaConFragmentos },
      { contextValue: construirContexto('10.50.0.11') }
    );

    expect(espiaAutenticar).not.toHaveBeenCalled();
    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.data).toBeUndefined();
      expect(respuesta.body.singleResult.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(respuesta.body.singleResult.errors?.[0]?.message).toBe(MENSAJE_LIMITE_ALIAS);
    }
  });

  it('CA-3: executeOperation permite consulta con exactamente 5 alias', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: `
          query CincoAliasPermitidos {
            a1: yo { id usuario rol }
            a2: yo { id usuario rol }
            a3: yo { id usuario rol }
            a4: yo { id usuario rol }
            a5: yo { id usuario rol }
          }
        `,
      },
      {
        contextValue: construirContexto('10.50.0.12', {
          id: 7,
          username: 'gql_f26_otro',
          rol: 'mozo',
          nombre: 'Otro F26',
        }),
      }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.errors).toBeUndefined();
      const esperado = { id: '7', usuario: 'gql_f26_otro', rol: 'MOZO' };
      expect(respuesta.body.singleResult.data).toEqual({
        a1: esperado,
        a2: esperado,
        a3: esperado,
        a4: esperado,
        a5: esperado,
      });
    }
  });

  it('CA-4: executeOperation bloquea el sexto intento de login sobre una cuenta con TOO_MANY_REQUESTS incluso con clave correcta', async () => {
    const servidor = crearServidorApollo();

    for (let i = 1; i <= 5; i++) {
      const resFallo = await servidor.executeOperation(
        {
          query: MUTACION_LOGIN,
          variables: { usuario: 'gql_f26_victima', contrasena: `erronea_${i}` },
        },
        { contextValue: construirContexto('10.1.0.1') }
      );
      expect(resFallo.body.kind).toBe('single');
      if (resFallo.body.kind === 'single') {
        expect(resFallo.body.singleResult.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
      }
    }

    const espiaAutenticar = vi.spyOn(usuariosService, 'autenticar');

    const resBloqueado = await servidor.executeOperation(
      {
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_f26_victima', contrasena: CLAVE_RESOLVER },
      },
      { contextValue: construirContexto('10.1.0.2') }
    );

    expect(espiaAutenticar).not.toHaveBeenCalled();
    expect(resBloqueado.body.kind).toBe('single');
    if (resBloqueado.body.kind === 'single') {
      expect(resBloqueado.body.singleResult.data).toBeNull();
      expect(resBloqueado.body.singleResult.errors?.[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
      expect(resBloqueado.body.singleResult.errors?.[0]?.message).toBe(
        MENSAJE_DEMASIADOS_INTENTOS_LOGIN
      );
    }

    const resOtraCuenta = await servidor.executeOperation(
      {
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_f26_otro', contrasena: CLAVE_RESOLVER },
      },
      { contextValue: construirContexto('10.1.0.2') }
    );

    expect(resOtraCuenta.body.kind).toBe('single');
    if (resOtraCuenta.body.kind === 'single') {
      expect(resOtraCuenta.body.singleResult.errors).toBeUndefined();
      expect(resOtraCuenta.body.singleResult.data).toEqual({
        login: {
          id: expect.any(String),
          usuario: 'gql_f26_otro',
          rol: 'MOZO',
        },
      });
    }
  });

  it('CA-5: executeOperation contabiliza cada alias login ejecutado dentro de una misma operacion', async () => {
    const servidor = crearServidorApollo();

    for (let i = 1; i <= 5; i++) {
      const resCombinado = await servidor.executeOperation(
        {
          query: `
            mutation CombinadoAlias($claveAux: String!, $claveVictima: String!) {
              a1: login(usuario: "gql_f26_aux", contrasena: $claveAux) {
                id
                usuario
              }
              a2: login(usuario: "gql_f26_victima", contrasena: $claveVictima) {
                id
                usuario
              }
            }
          `,
          variables: {
            claveAux: CLAVE_RESOLVER,
            claveVictima: `fallo_combinado_${i}`,
          },
        },
        { contextValue: construirContexto('10.2.0.1') }
      );

      expect(resCombinado.body.kind).toBe('single');
      if (resCombinado.body.kind === 'single') {
        expect(resCombinado.body.singleResult.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
      }
    }

    const resSexto = await servidor.executeOperation(
      {
        query: `
          mutation SextoTrasCombinados($claveAux: String!, $claveVictima: String!) {
            a1: login(usuario: "gql_f26_aux", contrasena: $claveAux) {
              id
            }
            a2: login(usuario: "gql_f26_victima", contrasena: $claveVictima) {
              id
            }
          }
        `,
        variables: {
          claveAux: CLAVE_RESOLVER,
          claveVictima: CLAVE_RESOLVER,
        },
      },
      { contextValue: construirContexto('10.2.0.2') }
    );

    expect(resSexto.body.kind).toBe('single');
    if (resSexto.body.kind === 'single') {
      expect(resSexto.body.singleResult.errors?.[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
      expect(resSexto.body.singleResult.errors?.[0]?.message).toBe(
        MENSAJE_DEMASIADOS_INTENTOS_LOGIN
      );
    }
  });
});
