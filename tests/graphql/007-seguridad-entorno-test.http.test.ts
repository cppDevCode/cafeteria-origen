import request from 'supertest';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import { inicializarBase } from '../../src/inicializar';

const MENSAJE_CONSULTA_INVALIDA = 'La consulta GraphQL no es válida.';

describe('007 — Seguridad GraphQL HTTP: aislamiento de resetear y sembrar solo en NODE_ENV=test', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
  });

  afterAll(async () => {
    process.env.NODE_ENV = 'test';
    await inicializarBase();
  }, 30_000);

  it('CA-3: POST /graphql en production y development no expone resetear ni sembrar en esquema ni introspeccion', async () => {
    process.env.NODE_ENV = 'production';
    for (const operacion of ['mutation { resetear }', 'mutation { sembrar }']) {
      const resProd = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: operacion });

      expect(resProd.status).toBe(400);
      expect(resProd.body.data).toBeUndefined();
      expect(resProd.body.errors).toBeDefined();
      expect(resProd.body.errors[0]?.extensions?.code).toBe('GRAPHQL_VALIDATION_FAILED');
      expect(resProd.body.errors[0]?.message).toBe(MENSAJE_CONSULTA_INVALIDA);

      const textoProd = JSON.stringify(resProd.body);
      expect(textoProd).not.toContain('Did you mean');
      expect(textoProd).not.toContain('resetear');
      expect(textoProd).not.toContain('sembrar');
    }

    process.env.NODE_ENV = 'development';
    for (const operacion of ['mutation { resetear }', 'mutation { sembrar }']) {
      const resDev = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: operacion });

      expect(resDev.status).toBe(400);
      expect(resDev.body.errors?.[0]?.extensions?.code).toBe('GRAPHQL_VALIDATION_FAILED');
    }

    const resIntroDev = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: 'query { __type(name: "Mutation") { fields { name } } }',
      });

    expect(resIntroDev.status).toBe(200);
    expect(resIntroDev.body.errors).toBeUndefined();
    const camposMutation = (
      resIntroDev.body.data?.__type?.fields as Array<{ name: string }> | undefined
    )?.map((f) => f.name);
    expect(Array.isArray(camposMutation)).toBe(true);
    expect(camposMutation).not.toContain('resetear');
    expect(camposMutation).not.toContain('sembrar');
  });

  it(
    'CA-3: alternar NODE_ENV entre test, development y production mantiene instancias Apollo aisladas',
    async () => {
      process.env.NODE_ENV = 'test';
      const resResetTest = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: 'mutation { resetear }' });
      expect(resResetTest.status).toBe(200);
      expect(resResetTest.body.errors).toBeUndefined();
      expect(resResetTest.body.data).toEqual({ resetear: true });

      const resSembrarTest = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: 'mutation { sembrar }' });
      expect(resSembrarTest.status).toBe(200);
      expect(resSembrarTest.body.errors).toBeUndefined();
      expect(resSembrarTest.body.data).toEqual({ sembrar: true });

      process.env.NODE_ENV = 'production';
      const resProdTrasTest = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: 'mutation { resetear }' });
      expect(resProdTrasTest.status).toBe(400);
      expect(resProdTrasTest.body.errors?.[0]?.extensions?.code).toBe(
        'GRAPHQL_VALIDATION_FAILED'
      );
      expect(resProdTrasTest.body.errors?.[0]?.message).toBe(MENSAJE_CONSULTA_INVALIDA);

      process.env.NODE_ENV = 'development';
      const resDevTrasTest = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: 'mutation { sembrar }' });
      expect(resDevTrasTest.status).toBe(400);
      expect(resDevTrasTest.body.errors?.[0]?.extensions?.code).toBe(
        'GRAPHQL_VALIDATION_FAILED'
      );

      process.env.NODE_ENV = 'test';
      const resRetornoTest = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: 'mutation { sembrar }' });
      expect(resRetornoTest.status).toBe(200);
      expect(resRetornoTest.body.errors).toBeUndefined();
      expect(resRetornoTest.body.data).toEqual({ sembrar: true });
    },
    30_000
  );
});
