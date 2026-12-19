import crypto from 'crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
import type { UsuarioSesion } from '../../src/tipos';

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

const QUERY_RESENAS = `
  query ListarResenas {
    resenas {
      id
      autor
      texto
      puntaje
      creadaEn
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

describe('016 — Nivel Integración HTTP: POST /graphql Query.resenas y Mutation.crearResena con cookie sid', () => {
  beforeEach(async () => {
    sesiones.clear();
    await db.query('DELETE FROM comentarios');
  });

  afterEach(async () => {
    sesiones.clear();
    await db.query('DELETE FROM comentarios');
  });

  it('CA-1: POST /graphql crearResena sin cookie sid devuelve UNAUTHENTICATED', async () => {
    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({
        query: MUTACION_CREAR_RESENA,
        variables: { texto: '', puntaje: 0 },
      });

    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
    expect(res.body.errors[0].message).toBe(
      'Necesitás iniciar sesión para realizar esta operación.'
    );

    const { rows } = await db.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM comentarios'
    );
    expect(rows[0]?.total).toBe(0);
  });

  it('CA-9: POST /graphql crearResena con variable puntaje decimal devuelve BAD_USER_INPUT', async () => {
    const sid = crearSesionDePrueba({
      id: 21,
      username: 'cliente_decimal',
      rol: 'cliente',
      nombre: 'Cliente',
    });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Rico', puntaje: 4.5 },
      });

    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');

    const { rows } = await db.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM comentarios'
    );
    expect(rows[0]?.total).toBe(0);
  });

  it('CA-10: POST /graphql crearResena con sesion guarda script crudo y no refleja la entrada en errores', async () => {
    const sid = crearSesionDePrueba({
      id: 22,
      username: 'barista_xss',
      rol: 'barista',
      nombre: 'Barista',
    });
    const textoConScript = '<script>alert("xss")</script> Excelente espresso';

    const resValida = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_CREAR_RESENA,
        variables: { texto: textoConScript, puntaje: 5 },
      });

    expect(resValida.status).toBe(200);
    expect(resValida.body.errors).toBeUndefined();
    expect(resValida.body.data.crearResena.texto).toBe(textoConScript);
    expect(resValida.body.data.crearResena.autor).toBe('barista_xss');

    const { rows } = await db.query<{ texto: string }>(
      'SELECT texto FROM comentarios WHERE id = $1',
      [Number(resValida.body.data.crearResena.id)]
    );
    expect(rows[0]?.texto).toBe(textoConScript);

    const textoLargoConScript = `${'<script>alert("xss")</script>'}${'a'.repeat(500)}`;
    const resError = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_CREAR_RESENA,
        variables: { texto: textoLargoConScript, puntaje: 5 },
      });

    expect(resError.body.errors).toBeDefined();
    expect(resError.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resError.body.errors[0].message).toBe(
      'El texto de la reseña no puede superar los 500 caracteres.'
    );
    expect(resError.body.errors[0].message).not.toContain('<script>');
  });

  it('CA-11: POST /graphql crearResena toma autor de context.usuario.username e ignora variable extra autor', async () => {
    const sid = crearSesionDePrueba({
      id: 10,
      username: 'valentina',
      rol: 'admin',
      nombre: 'Nombre Distinto Al Username',
    });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_CREAR_RESENA,
        variables: {
          texto: 'Excelente atención',
          puntaje: 5,
          autor: 'impostor',
        },
      });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.crearResena.autor).toBe('valentina');
    expect(res.body.data.crearResena.texto).toBe('Excelente atención');
    expect(res.body.data.crearResena.puntaje).toBe(5);

    const { rows } = await db.query<{ autor: string }>(
      'SELECT autor FROM comentarios WHERE id = $1',
      [Number(res.body.data.crearResena.id)]
    );
    expect(rows[0]?.autor).toBe('valentina');
  });

  it('CA-13: POST /graphql Query.resenas responde publicamente ordenada por id DESC con creadaEn ISO 8601', async () => {
    const fecha1 = new Date('2026-05-03T10:00:00.000Z');
    const fecha2 = new Date('2026-05-03T12:00:00.000Z');

    const primera = await db.query<{ id: number }>(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4) RETURNING id',
      ['martin', 'Muy rico latte', 4, fecha1]
    );
    const segunda = await db.query<{ id: number }>(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4) RETURNING id',
      ['julia', 'Excelente flat white', 5, fecha2]
    );

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: QUERY_RESENAS });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data).toEqual({
      resenas: [
        {
          id: String(segunda.rows[0].id),
          autor: 'julia',
          texto: 'Excelente flat white',
          puntaje: 5,
          creadaEn: fecha2.toISOString(),
        },
        {
          id: String(primera.rows[0].id),
          autor: 'martin',
          texto: 'Muy rico latte',
          puntaje: 4,
          creadaEn: fecha1.toISOString(),
        },
      ],
    });
  });

  it('CA-15: POST /graphql crearResena con puntajes 1 y 5 persiste y devuelve Resena completa', async () => {
    const sid = crearSesionDePrueba({
      id: 30,
      username: 'mozo_sala',
      rol: 'mozo',
      nombre: 'Mozo',
    });

    for (const puntaje of [1, 5] as const) {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .set('Cookie', `sid=${sid}`)
        .send({
          query: MUTACION_CREAR_RESENA,
          variables: { texto: 'Muy buen espresso', puntaje },
        });

      expect(res.status).toBe(200);
      expect(res.body.errors).toBeUndefined();

      const resena = res.body.data.crearResena;
      expect(typeof resena.id).toBe('string');
      expect(resena.id.length).toBeGreaterThan(0);
      expect(resena.autor).toBe('mozo_sala');
      expect(resena.texto).toBe('Muy buen espresso');
      expect(resena.puntaje).toBe(puntaje);
      expect(new Date(resena.creadaEn).toISOString()).toBe(resena.creadaEn);
    }

    const { rows } = await db.query<{ calificacion: number }>(
      'SELECT calificacion FROM comentarios ORDER BY id ASC'
    );
    expect(rows.map((r) => r.calificacion)).toEqual([1, 5]);
  });
});
