import crypto from 'crypto';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';

describe('001 — Nivel Integración HTTP: POST /graphql, rechazo GET mutaciones, cookie sid y salud', () => {
  afterEach(() => {
    sesiones.clear();
  });

  it('CA-1: POST /graphql responde HTTP 200 con data ante una query valida', async () => {
    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: 'query ConsultaSaludGraphQL { __typename yo { id usuario rol } }',
      });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data).toEqual({
      __typename: 'Query',
      yo: null,
    });
  });

  it('CA-2: GET /graphql rechaza cualquier mutacion y nunca ejecuta su resolver', async () => {
    const res = await request(app)
      .get('/graphql')
      .set('Apollo-Require-Preflight', 'true')
      .query({ query: 'mutation IntentarLogoutPorGet { logout }' });

    expect(res.status).toBe(405);
    expect(res.body.data).toBeNull();
    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(res.body.errors[0].message).toBe(
      'Las mutaciones solo se aceptan mediante POST /graphql.'
    );
  });

  it('CA-3: POST /graphql construye el contexto leyendo el usuario desde la cookie sid', async () => {
    const sidValida = crypto.randomBytes(32).toString('hex');
    sesiones.set(sidValida, {
      usuario: {
        id: 10,
        username: 'valentina',
        rol: 'admin',
        nombre: 'Valentina',
      },
      creadaEn: Date.now(),
      expiraEn: Date.now() + TTL_SESION_MS,
    });

    const resAutenticada = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidValida}`)
      .send({
        query: 'query ObtenerUsuarioDeSesion { yo { id usuario rol } }',
      });

    expect(resAutenticada.status).toBe(200);
    expect(resAutenticada.body.errors).toBeUndefined();
    expect(resAutenticada.body.data).toEqual({
      yo: {
        id: '10',
        usuario: 'valentina',
        rol: 'ADMIN',
      },
    });

    const sidVencida = crypto.randomBytes(32).toString('hex');
    sesiones.set(sidVencida, {
      usuario: {
        id: 11,
        username: 'barista',
        rol: 'barista',
        nombre: 'Barista',
      },
      creadaEn: Date.now() - TTL_SESION_MS * 2,
      expiraEn: Date.now() - 1000,
    });

    const resVencida = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidVencida}`)
      .send({
        query: 'query ObtenerUsuarioVencido { yo { id } }',
      });

    expect(resVencida.status).toBe(200);
    expect(resVencida.body.data).toEqual({ yo: null });
    expect(sesiones.has(sidVencida)).toBe(false);
  });

  it('CA-6: GET /api/salud conserva respuesta HTTP 200 ok true para healthcheck', async () => {
    const res = await request(app).get('/api/salud');

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.servicio).toBe('cafeteria-origen');
  });
});
