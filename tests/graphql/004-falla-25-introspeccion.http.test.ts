import crypto from 'crypto';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';

const MENSAJE_ESPERADO = 'La introspección del esquema está deshabilitada en producción.';

describe('004 — Seguridad GraphQL HTTP: Falla #25 (Introspección y Sandbox cerrados en producción)', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
    sesiones.clear();
  });

  it('CA-1: POST /graphql en production bloquea __schema incluso para sesion ADMIN y sin filtrar motor en ingles', async () => {
    // Primero ejercitamos una consulta en test para verificar que el middleware
    // no quede pegado a una instancia permisiva cuando NODE_ENV pasa a production.
    const previaTest = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: 'query PreviaTest { __schema { queryType { name } } }' });
    expect(previaTest.status).toBe(200);
    expect(previaTest.body.data?.__schema?.queryType?.name).toBe('Query');

    const sidAdmin = crypto.randomBytes(32).toString('hex');
    sesiones.set(sidAdmin, {
      usuario: {
        id: 1,
        username: 'admin',
        rol: 'admin',
        nombre: 'Administración',
      },
      creadaEn: Date.now(),
      expiraEn: Date.now() + TTL_SESION_MS,
    });

    process.env.NODE_ENV = 'production';

    const resProd = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sidAdmin}`)
      .send({
        query:
          'query DescargarEsquema { esquema: __schema { types { name } mutationType { fields { name } } } }',
      });

    expect(resProd.body.data).toBeUndefined();
    expect(resProd.body.errors).toBeDefined();
    expect(resProd.body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    expect(resProd.body.errors[0].message).toBe(MENSAJE_ESPERADO);

    const cuerpoTexto = JSON.stringify(resProd.body);
    expect(cuerpoTexto).not.toContain('cambiarRol');
    expect(cuerpoTexto).not.toContain('probarConexion');
    expect(cuerpoTexto).not.toContain('Apollo Server');
    expect(cuerpoTexto).not.toContain('stacktrace');
  });

  it('CA-2: POST /graphql en production bloquea __type sobre tipos sensibles como Mutation y Usuario', async () => {
    process.env.NODE_ENV = 'production';

    const resTipo = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query:
          'query EspiarTipo { mutaciones: __type(name: "Mutation") { fields { name } } }',
      });

    expect(resTipo.body.data).toBeUndefined();
    expect(resTipo.body.errors).toBeDefined();
    expect(resTipo.body.errors[0].extensions.code).toBe('GRAPHQL_VALIDATION_FAILED');
    expect(resTipo.body.errors[0].message).toBe(MENSAJE_ESPERADO);
    expect(JSON.stringify(resTipo.body)).not.toContain('cambiarRol');
  });

  it('CA-3: GET /graphql con Accept text/html en production no entrega Apollo Sandbox ni Playground HTML', async () => {
    process.env.NODE_ENV = 'production';

    const sinPreflight = await request(app).get('/graphql').set('Accept', 'text/html');
    expect(sinPreflight.headers['content-type'] ?? '').not.toMatch(/text\/html/i);
    expect(sinPreflight.text).not.toMatch(/<!DOCTYPE html>|<html|Apollo Sandbox|Playground/i);

    const conPreflight = await request(app)
      .get('/graphql')
      .set('Accept', 'text/html')
      .set('Apollo-Require-Preflight', 'true');
    expect(conPreflight.headers['content-type'] ?? '').not.toMatch(/text\/html/i);
    expect(conPreflight.text).not.toMatch(/<!DOCTYPE html>|<html|Apollo Sandbox|Playground/i);
  });

  it('CA-4: POST /graphql en production resuelve operaciones normales con __typename', async () => {
    process.env.NODE_ENV = 'production';

    const resNormal = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: 'query ConsultaLegitima { __typename yo { id } }',
      });

    expect(resNormal.status).toBe(200);
    expect(resNormal.body.errors).toBeUndefined();
    expect(resNormal.body.data).toEqual({
      __typename: 'Query',
      yo: null,
    });
  });

  it('CA-5: POST /graphql en test y development permite consultar __schema y __type', async () => {
    for (const entorno of ['test', 'development'] as const) {
      process.env.NODE_ENV = entorno;

      const resLocal = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({
          query:
            'query IntrospeccionHabilitada { __schema { queryType { name } } __type(name: "Rol") { name } }',
        });

      expect(resLocal.status).toBe(200);
      expect(resLocal.body.errors).toBeUndefined();
      expect(resLocal.body.data).toEqual({
        __schema: { queryType: { name: 'Query' } },
        __type: { name: 'Rol' },
      });
    }
  });
});
