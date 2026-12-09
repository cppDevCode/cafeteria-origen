import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { MAX_VIDA_MS, sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';

const CLAVE_HTTP = 'Clave_Http_002!';

const MUTACION_LOGIN = `
  mutation LoginHttp($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

const MUTACION_LOGOUT = `
  mutation LogoutHttp {
    logout
  }
`;

const QUERY_YO = `
  query YoHttp {
    yo {
      id
      usuario
      rol
    }
  }
`;

function extraerCabeceraSetCookie(headers: Record<string, unknown>): string {
  const valor = headers['set-cookie'];
  if (Array.isArray(valor)) {
    return valor.filter((item): item is string => typeof item === 'string').join('; ');
  }
  return typeof valor === 'string' ? valor : '';
}

function extraerSidDeSetCookie(setCookie: string): string | null {
  const coincidencia = /sid=([0-9a-f]{64})/i.exec(setCookie);
  return coincidencia ? coincidencia[1] : null;
}

describe('002 — Nivel Integración HTTP: Ciclo de sesión cookie sid sobre POST /graphql', () => {
  beforeAll(async () => {
    const hash = await bcrypt.hash(CLAVE_HTTP, 12);
    await db.query(
      `INSERT INTO usuarios (username, password, rol, nombre)
       VALUES ($1, $2, 'admin', 'Admin HTTP'),
              ($3, $2, 'barista', 'Barista HTTP'),
              ($4, $2, 'mozo', 'Mozo HTTP')
       ON CONFLICT (username) DO UPDATE SET password = EXCLUDED.password, rol = EXCLUDED.rol`,
      ['gql_http_admin', hash, 'gql_http_barista', 'gql_http_mozo']
    );
  });

  afterEach(() => {
    sesiones.clear();
  });

  afterAll(async () => {
    sesiones.clear();
    await db.query("DELETE FROM usuarios WHERE username LIKE 'gql_http_%'");
  });

  it('CA-1: POST /graphql login valido emite cookie sid con HttpOnly, SameSite=Lax y Secure en produccion', async () => {
    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_admin', contrasena: CLAVE_HTTP },
      });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.login).toEqual({
      id: expect.any(String),
      usuario: 'gql_http_admin',
      rol: 'ADMIN',
    });

    const cookieDev = extraerCabeceraSetCookie(res.headers);
    const sidDev = extraerSidDeSetCookie(cookieDev);
    expect(sidDev).not.toBeNull();
    expect(cookieDev).toMatch(/HttpOnly/i);
    expect(cookieDev).toMatch(/SameSite=Lax/i);
    expect(cookieDev).toMatch(/Path=\//i);
    expect(sidDev ? sesiones.has(sidDev) : false).toBe(true);

    const entornoOriginal = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const resProd = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({
          query: MUTACION_LOGIN,
          variables: { usuario: 'gql_http_admin', contrasena: CLAVE_HTTP },
        });

      const cookieProd = extraerCabeceraSetCookie(resProd.headers);
      expect(cookieProd).toMatch(/HttpOnly/i);
      expect(cookieProd).toMatch(/SameSite=Lax/i);
      expect(cookieProd).toMatch(/Secure/i);
    } finally {
      process.env.NODE_ENV = entornoOriginal;
    }
  });

  it('CA-2: POST /graphql login rechaza contrasena incorrecta y usuario inexistente sin emitir cookie sid', async () => {
    const resClaveMal = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_barista', contrasena: 'incorrecta' },
      });

    expect(resClaveMal.status).toBe(200);
    expect(resClaveMal.body.data).toBeNull();
    expect(resClaveMal.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    expect(extraerCabeceraSetCookie(resClaveMal.headers)).toBe('');

    const resUsuarioInexistente = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'fantasma_http_002', contrasena: 'loquesea' },
      });

    expect(resUsuarioInexistente.status).toBe(200);
    expect(resUsuarioInexistente.body.data).toBeNull();
    expect(resUsuarioInexistente.body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
    expect(extraerCabeceraSetCookie(resUsuarioInexistente.headers)).toBe('');
    expect(sesiones.size).toBe(0);
  });

  it('CA-5: POST /graphql Query.yo devuelve el usuario autenticado al enviar la cookie sid de login', async () => {
    const agente = request.agent(app);

    const resLogin = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_barista', contrasena: CLAVE_HTTP },
      });

    expect(resLogin.body.errors).toBeUndefined();

    const resYo = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: QUERY_YO });

    expect(resYo.status).toBe(200);
    expect(resYo.body.errors).toBeUndefined();
    expect(resYo.body.data.yo).toEqual({
      id: resLogin.body.data.login.id,
      usuario: 'gql_http_barista',
      rol: 'BARISTA',
    });
  });

  it('CA-6: POST /graphql Query.yo devuelve null sin cookie o cuando la sesion vence por TTL o vida maxima', async () => {
    const resSinCookie = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: QUERY_YO });

    expect(resSinCookie.status).toBe(200);
    expect(resSinCookie.body.errors).toBeUndefined();
    expect(resSinCookie.body.data).toEqual({ yo: null });

    const resLoginTtl = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_barista', contrasena: CLAVE_HTTP },
      });
    const sidTtl = extraerSidDeSetCookie(extraerCabeceraSetCookie(resLoginTtl.headers));
    expect(sidTtl).not.toBeNull();
    const sesionTtl = sidTtl ? sesiones.get(sidTtl) : undefined;
    if (sesionTtl) {
      sesionTtl.expiraEn = Date.now() - 1000;
    }

    const resVencidaTtl = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidTtl}`)
      .send({ query: QUERY_YO });

    expect(resVencidaTtl.body.data).toEqual({ yo: null });
    expect(sidTtl ? sesiones.has(sidTtl) : true).toBe(false);

    const resLoginMaxVida = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_mozo', contrasena: CLAVE_HTTP },
      });
    const sidMax = extraerSidDeSetCookie(extraerCabeceraSetCookie(resLoginMaxVida.headers));
    expect(sidMax).not.toBeNull();
    const sesionMax = sidMax ? sesiones.get(sidMax) : undefined;
    if (sesionMax) {
      sesionMax.creadaEn = Date.now() - MAX_VIDA_MS - 1000;
      sesionMax.expiraEn = Date.now() + TTL_SESION_MS;
    }

    const resVencidaMax = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidMax}`)
      .send({ query: QUERY_YO });

    expect(resVencidaMax.body.data).toEqual({ yo: null });
    expect(sidMax ? sesiones.has(sidMax) : true).toBe(false);
  });

  it('CA-7: POST /graphql Mutation.logout destruye la sesion en el servidor e invalida reutilizar la cookie sid', async () => {
    const agente = request.agent(app);

    const resLogin = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_mozo', contrasena: CLAVE_HTTP },
      });

    const sidCapturado = extraerSidDeSetCookie(extraerCabeceraSetCookie(resLogin.headers));
    expect(sidCapturado).not.toBeNull();
    expect(sidCapturado ? sesiones.has(sidCapturado) : false).toBe(true);

    const resLogout = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: MUTACION_LOGOUT });

    expect(resLogout.status).toBe(200);
    expect(resLogout.body.errors).toBeUndefined();
    expect(resLogout.body.data).toEqual({ logout: true });
    expect(sidCapturado ? sesiones.has(sidCapturado) : true).toBe(false);
    expect(extraerCabeceraSetCookie(resLogout.headers)).toMatch(/sid=;/i);

    const resReplaySidViejo = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidCapturado}`)
      .send({ query: QUERY_YO });

    expect(resReplaySidViejo.body.data).toEqual({ yo: null });
  });

  it('CA-8: POST /graphql Mutation.login regenera el identificador sid e invalida la sesion previa', async () => {
    const agente = request.agent(app);

    const primerLogin = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_barista', contrasena: CLAVE_HTTP },
      });

    const sidInicial = extraerSidDeSetCookie(extraerCabeceraSetCookie(primerLogin.headers));
    expect(sidInicial).not.toBeNull();

    const segundoLogin = await agente
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_LOGIN,
        variables: { usuario: 'gql_http_admin', contrasena: CLAVE_HTTP },
      });

    const sidNuevo = extraerSidDeSetCookie(extraerCabeceraSetCookie(segundoLogin.headers));
    expect(sidNuevo).not.toBeNull();
    expect(sidNuevo).not.toBe(sidInicial);
    expect(sidInicial ? sesiones.has(sidInicial) : true).toBe(false);
    expect(sidNuevo ? sesiones.has(sidNuevo) : false).toBe(true);

    const resConSidViejo = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidInicial}`)
      .send({ query: QUERY_YO });

    expect(resConSidViejo.body.data).toEqual({ yo: null });
  });
});
