import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { sesiones } from '../../src/middleware/sesion';

const CLAVE_SEGURIDAD = 'Sec_Gql_Clave_2026!';

const MUTACION_LOGIN = `
  mutation LoginSeguridad($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

const QUERY_YO = `
  query YoSeguridad {
    yo {
      id
      usuario
      rol
    }
  }
`;

describe('002 — Seguridad GraphQL · Login (migración de tests/seguridad-login.test.ts)', () => {
  beforeAll(async () => {
    const hash = await bcrypt.hash(CLAVE_SEGURIDAD, 12);
    await db.query(
      `INSERT INTO usuarios (username, password, rol, nombre)
       VALUES ('sec_gql_enum', $1, 'barista', 'Usuario Enum'),
              ('admin', $1, 'admin', 'Administración')
       ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password`,
      [hash]
    );
  });

  afterEach(() => {
    sesiones.clear();
  });

  afterAll(async () => {
    sesiones.clear();
    await db.query("DELETE FROM usuarios WHERE username = 'sec_gql_enum'");
  });

  it('CA-2: los mensajes de login en GraphQL son genericos e identicos sin enumeracion de usuarios', async () => {
    const inexistente = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'usuario-que-no-existe-xyz', contrasena: 'x' },
      });

    const contrasenaIncorrecta = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'sec_gql_enum', contrasena: 'contraseña-equivocada' },
      });

    const errorInexistente = inexistente.body.errors?.[0];
    const errorClaveIncorrecta = contrasenaIncorrecta.body.errors?.[0];

    expect(errorInexistente).toBeDefined();
    expect(errorClaveIncorrecta).toBeDefined();
    expect(errorInexistente.extensions.code).toBe('UNAUTHENTICATED');
    expect(errorClaveIncorrecta.extensions.code).toBe('UNAUTHENTICATED');
    expect(errorInexistente.message).toBe('Usuario o contraseña incorrectos.');
    expect(errorInexistente.message).toBe(errorClaveIncorrecta.message);
  });

  it('CA-9: login en GraphQL bloquea bypass SQL OR 1=1 y no deja sesion abierta en Query.yo', async () => {
    const agente = request.agent(app);

    const resLogin = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: "' OR 1=1 --", contrasena: 'cualquiera' },
      });

    expect(resLogin.body.data).toBeNull();
    expect(resLogin.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const resYo = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: QUERY_YO });

    expect(resYo.body.data).toEqual({ yo: null });
  });

  it('CA-10: login en GraphQL bloquea payload admin con comentario SQL sin contrasena valida', async () => {
    const resLogin = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: "admin'--", contrasena: 'cualquiera' },
      });

    expect(resLogin.body.data).toBeNull();
    expect(resLogin.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    expect(resLogin.body.errors?.[0]?.message).toBe('Usuario o contraseña incorrectos.');
  });

  it('CA-11: login en GraphQL nunca refleja etiquetas script en errors[].message', async () => {
    const payloadXss = '<script>alert(1)</script>';

    const resCredenciales = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: payloadXss, contrasena: 'cualquiera' },
      });

    const textoCredenciales = JSON.stringify(resCredenciales.body);
    expect(textoCredenciales).not.toContain('<script>');
    expect(resCredenciales.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const resValidacion = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: payloadXss, contrasena: '' },
      });

    const textoValidacion = JSON.stringify(resValidacion.body);
    expect(textoValidacion).not.toContain('<script>');
    expect(resValidacion.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });
});
