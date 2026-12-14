import crypto from 'crypto';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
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

function crearSesionDePrueba(usuario: UsuarioSesion): string {
  const sid = crypto.randomBytes(32).toString('hex');
  sesiones.set(sid, {
    usuario,
    creadaEn: Date.now(),
    expiraEn: Date.now() + TTL_SESION_MS,
  });
  return sid;
}

describe('019 — Seguridad GraphQL HTTP: Falla #31 (sugerencias del esquema y reflejo de entrada)', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
    sesiones.clear();
  });

  it('CA-1: POST /graphql en production oculta Did you mean, nombres del esquema y literales inline en errores de validacion', async () => {
    process.env.NODE_ENV = 'production';

    const consultasInvalidas = [
      '{ usuarioss { id } }',
      'mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }',
      'mutation { crearResena(texto: "Cafe", puntaje: "<script>alert(1)</script>") { id } }',
    ];

    for (const query of consultasInvalidas) {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query });

      expect(res.body.data).toBeUndefined();
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
      expect(res.body.errors[0].locations).toBeDefined();
      expect(res.body.errors[0].message).toBe(MENSAJE_CONSULTA_INVALIDA);

      const cuerpoTexto = JSON.stringify(res.body);
      expect(cuerpoTexto).not.toContain('Did you mean');
      expect(cuerpoTexto).not.toContain('usuarios');
      expect(cuerpoTexto).not.toContain('usuarioss');
      expect(cuerpoTexto).not.toContain('cambiarRol');
      expect(cuerpoTexto).not.toContain('cambiarRool');
      expect(cuerpoTexto).not.toContain('Query');
      expect(cuerpoTexto).not.toContain('Mutation');
      expect(cuerpoTexto).not.toMatch(/<script/i);
      expect(cuerpoTexto).not.toContain('stacktrace');
    }
  });

  it('CA-3: POST /graphql en development devuelve sugerencias Did you mean para usuarioss y cambiarRool', async () => {
    process.env.NODE_ENV = 'development';

    const casos: ReadonlyArray<{ readonly query: string; readonly sugerencia: string }> = [
      { query: '{ usuarioss { id } }', sugerencia: 'usuarios' },
      {
        query: 'mutation { cambiarRool(usuarioId: "1", rol: ADMIN) { id } }',
        sugerencia: 'cambiarRol',
      },
    ];

    for (const caso of casos) {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query: caso.query });

      expect(res.body.data).toBeUndefined();
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
      expect(res.body.errors[0].message).toContain('Did you mean');
      expect(res.body.errors[0].message).toContain(caso.sugerencia);
    }
  });

  it('CA-4: POST /graphql en production mantiene el rechazo especifico de introspeccion de la rama 004', async () => {
    process.env.NODE_ENV = 'production';

    const consultasIntrospeccion = [
      'query { __schema { queryType { name } } }',
      'query { __type(name: "Mutation") { name fields { name } } }',
    ];

    for (const query of consultasIntrospeccion) {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send({ query });

      expect(res.body.data).toBeUndefined();
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].extensions).toEqual({ code: 'GRAPHQL_VALIDATION_FAILED' });
      expect(res.body.errors[0].locations).toBeDefined();
      expect(res.body.errors[0].message).toBe(MENSAJE_INTROSPECCION_DESHABILITADA);

      const cuerpoTexto = JSON.stringify(res.body);
      expect(cuerpoTexto).not.toContain('Apollo Server');
      expect(cuerpoTexto).not.toContain('stacktrace');
      expect(cuerpoTexto).not.toContain(MENSAJE_CONSULTA_INVALIDA);
    }
  });

  it('CA-5: POST /graphql en production no refleja script en errores de sintaxis GRAPHQL_PARSE_FAILED', async () => {
    const documentoInvalido = '{ "<script>alert(1)</script>" }';

    process.env.NODE_ENV = 'production';
    const resProd = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: documentoInvalido });

    expect(resProd.body.data).toBeUndefined();
    expect(resProd.body.errors).toBeDefined();
    expect(resProd.body.errors[0].extensions).toEqual({ code: 'GRAPHQL_PARSE_FAILED' });
    expect(resProd.body.errors[0].locations).toBeDefined();
    expect(resProd.body.errors[0].message).toBe(MENSAJE_CONSULTA_INVALIDA);

    const cuerpoProd = JSON.stringify(resProd.body);
    expect(cuerpoProd).not.toMatch(/<script/i);
    expect(cuerpoProd).not.toContain('Syntax Error');
    expect(cuerpoProd).not.toContain('stacktrace');

    process.env.NODE_ENV = 'development';
    const resDev = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: documentoInvalido });

    expect(resDev.body.errors).toBeDefined();
    expect(resDev.body.errors[0].extensions).toEqual({ code: 'GRAPHQL_PARSE_FAILED' });
    expect(resDev.body.errors[0].message).toContain('Syntax Error');
  });

  it('CA-6: POST /graphql nunca devuelve HTML sin escapar ni valores reflejados en errores de coercion de variables en ningun entorno', async () => {
    const casos: ReadonlyArray<{
      readonly query: string;
      readonly variables: Record<string, unknown>;
    }> = [
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Muy buen café', puntaje: '<script>alert(1)</script>' },
      },
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Muy buen café', puntaje: 4.5 },
      },
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Muy buen café' },
      },
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Muy buen café', puntaje: null },
      },
      {
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: '1', rol: 'ADMN' },
      },
    ];

    for (const entorno of ['development', 'test', 'production'] as const) {
      process.env.NODE_ENV = entorno;

      for (const caso of casos) {
        const res = await request(app)
          .post('/graphql')
          .set('Content-Type', 'application/json')
          .send({
            query: caso.query,
            variables: caso.variables,
          });

        expect(res.body.data).toBeUndefined();
        expect(res.body.errors).toBeDefined();
        expect(res.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
        expect(res.body.errors[0].locations).toBeDefined();
        expect(res.body.errors[0].message).toBe(MENSAJE_VARIABLES_INVALIDAS);

        const cuerpoTexto = JSON.stringify(res.body);
        expect(cuerpoTexto).not.toMatch(/<script/i);
        expect(cuerpoTexto).not.toContain('4.5');
        expect(cuerpoTexto).not.toContain('ADMN');
        expect(cuerpoTexto).not.toContain('ADMIN');
        expect(cuerpoTexto).not.toContain('$puntaje');
        expect(cuerpoTexto).not.toContain('$rol');
        expect(cuerpoTexto).not.toContain('Did you mean');
        expect(cuerpoTexto).not.toContain('stacktrace');
      }
    }
  });

  it('CA-7: POST /graphql conserva el mensaje de validacion de dominio en castellano al fallar crearResena con Zod', async () => {
    const sid = crearSesionDePrueba({
      id: 10,
      username: 'valentina',
      rol: 'cliente',
      nombre: 'Valentina',
    });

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

    for (const entorno of ['test', 'development', 'production'] as const) {
      process.env.NODE_ENV = entorno;

      for (const caso of casosDominio) {
        const res = await request(app)
          .post('/graphql')
          .set('Content-Type', 'application/json')
          .set('Cookie', `sid=${sid}`)
          .send({
            query: MUTACION_CREAR_RESENA,
            variables: caso.variables,
          });

        expect(res.body.errors).toBeDefined();
        expect(res.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
        expect(res.body.errors[0].message).toBe(caso.mensajeEsperado);
        expect(res.body.errors[0].message).not.toBe(MENSAJE_VARIABLES_INVALIDAS);
        expect(JSON.stringify(res.body)).not.toContain('stacktrace');
      }
    }
  });
});
