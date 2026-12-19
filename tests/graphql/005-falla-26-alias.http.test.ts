import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import {
  MENSAJE_DEMASIADOS_INTENTOS_LOGIN,
  reiniciarRateLimitLogin,
} from '../../src/graphql/rate-limit';
import { MENSAJE_LIMITE_ALIAS } from '../../src/graphql/seguridad';
import { sesiones } from '../../src/middleware/sesion';

const CLAVE_HTTP = 'Sec_F26_Http_2026!';

const MUTACION_LOGIN = `
  mutation LoginHttpF26($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

function extraerSetCookie(headers: Record<string, unknown>): string {
  const valor = headers['set-cookie'];
  if (Array.isArray(valor)) {
    return valor.filter((item): item is string => typeof item === 'string').join('; ');
  }
  return typeof valor === 'string' ? valor : '';
}

describe('005 — Seguridad GraphQL HTTP: Falla #26 y #12 TP4 (Alias y Fuerza Bruta sobre POST /graphql)', () => {
  beforeAll(async () => {
    const hash = await bcrypt.hash(CLAVE_HTTP, 12);
    await db.query(
      `INSERT INTO usuarios (username, password, rol, nombre)
       VALUES ('sec_brute_gql', $1, 'barista', 'Sec Brute GraphQL'),
              ('sec_aux_gql', $1, 'cliente', 'Sec Aux GraphQL'),
              ('sec_otra_gql', $1, 'mozo', 'Sec Otra GraphQL')
       ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, rol = EXCLUDED.rol`,
      [hash]
    );
  });

  beforeEach(() => {
    reiniciarRateLimitLogin();
    sesiones.clear();
  });

  afterEach(() => {
    reiniciarRateLimitLogin();
    sesiones.clear();
  });

  afterAll(async () => {
    await db.query("DELETE FROM usuarios WHERE username LIKE 'sec_%_gql'");
  });

  it('CA-1: POST /graphql rechaza ataque con multiples alias login por encima de 5 con BAD_USER_INPUT', async () => {
    const mutaciones = Array.from(
      { length: 10 },
      (_, idx) =>
        `a${idx + 1}: login(usuario: "sec_brute_gql", contrasena: "intento_${idx}") { id }`
    ).join('\n');

    const resDirectos = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: `mutation AtaqueDiezAlias {\n${mutaciones}\n}` });

    expect(resDirectos.body.data).toBeUndefined();
    expect(resDirectos.body.errors).toBeDefined();
    expect(resDirectos.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resDirectos.body.errors[0].message).toBe(MENSAJE_LIMITE_ALIAS);
    expect(JSON.stringify(resDirectos.body)).not.toContain('codigoSeguridad');
    expect(JSON.stringify(resDirectos.body)).not.toContain('stacktrace');
    expect(sesiones.size).toBe(0);

    const resFragmento = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: `
          fragment TresIntentos on Mutation {
            x1: login(usuario: "sec_brute_gql", contrasena: "f1") { id }
            x2: login(usuario: "sec_brute_gql", contrasena: "f2") { id }
            x3: login(usuario: "sec_brute_gql", contrasena: "f3") { id }
          }
          mutation AtaqueFragmentoRepetido {
            ...TresIntentos
            ...TresIntentos
          }
        `,
      });

    expect(resFragmento.body.data).toBeUndefined();
    expect(resFragmento.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resFragmento.body.errors?.[0]?.message).toBe(MENSAJE_LIMITE_ALIAS);

    const resValidoPosterior = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'sec_brute_gql', contrasena: CLAVE_HTTP },
      });

    expect(resValidoPosterior.status).toBe(200);
    expect(resValidoPosterior.body.errors).toBeUndefined();
    expect(resValidoPosterior.body.data.login.usuario).toBe('sec_brute_gql');
  });

  it('CA-4: POST /graphql bloquea intentos repetidos de login sobre una cuenta con TOO_MANY_REQUESTS mientras otra cuenta en otra IP sigue operativa', async () => {
    for (let i = 0; i < 5; i++) {
      const resFallo = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({
          query: MUTACION_LOGIN,
          variables: { usuario: 'sec_brute_gql', contrasena: `incorrecta_${i}` },
        });

      expect(resFallo.status).toBe(200);
      expect(resFallo.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    }

    const resBloqueado = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'sec_brute_gql', contrasena: CLAVE_HTTP },
      });

    expect(resBloqueado.body.data).toBeNull();
    expect(resBloqueado.body.errors?.[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
    expect(resBloqueado.body.errors?.[0]?.message).toBe(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    expect(extraerSetCookie(resBloqueado.headers)).toBe('');
    expect(sesiones.size).toBe(0);

    const resOtraCuenta = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'sec_otra_gql', contrasena: CLAVE_HTTP },
      });

    expect(resOtraCuenta.status).toBe(200);
    expect(resOtraCuenta.body.errors).toBeUndefined();
    expect(resOtraCuenta.body.data.login).toEqual({
      id: expect.any(String),
      usuario: 'sec_otra_gql',
      rol: 'MOZO',
    });
    expect(extraerSetCookie(resOtraCuenta.headers)).toMatch(/sid=/);
  });

  it('CA-5: POST /graphql cuenta intentos fallidos enviados con alias dentro de peticiones combinadas', async () => {
    for (let i = 1; i <= 5; i++) {
      const resCombinado = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({
          query: `
            mutation CombinadoHttp($claveAux: String!, $claveVictima: String!) {
              a1: login(usuario: "sec_aux_gql", contrasena: $claveAux) { id }
              a2: login(usuario: "sec_brute_gql", contrasena: $claveVictima) { id }
            }
          `,
          variables: {
            claveAux: CLAVE_HTTP,
            claveVictima: `erronea_http_${i}`,
          },
        });

      expect(resCombinado.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    }

    const resBloqueado = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'sec_brute_gql', contrasena: CLAVE_HTTP },
      });

    expect(resBloqueado.body.data).toBeNull();
    expect(resBloqueado.body.errors?.[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
    expect(resBloqueado.body.errors?.[0]?.message).toBe(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
  });

  it('CA-6: POST /graphql bloquea password spraying desde la misma IP tras 10 intentos aunque cambie de usuario e ignora X-Forwarded-For falso', async () => {
    for (let i = 1; i <= 10; i++) {
      const resSpray = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .set('X-Forwarded-For', `203.0.113.${i}`)
        .send({
          query: MUTACION_LOGIN,
          variables: { usuario: `spray_005_${i}`, contrasena: 'PasswordComun123' },
        });

      expect(resSpray.status).toBe(200);
      expect(resSpray.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    }

    const resBloqueadoPorIp = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('X-Forwarded-For', '198.51.100.77')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'sec_otra_gql', contrasena: CLAVE_HTTP },
      });

    expect(resBloqueadoPorIp.body.data).toBeNull();
    expect(resBloqueadoPorIp.body.errors?.[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
    expect(resBloqueadoPorIp.body.errors?.[0]?.message).toBe(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    expect(extraerSetCookie(resBloqueadoPorIp.headers)).toBe('');
    expect(sesiones.size).toBe(0);
  });
});
