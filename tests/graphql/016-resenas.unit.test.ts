import { GraphQLError } from 'graphql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import { esquemaCrearResena } from '../../src/graphql/resolvers/resena.resolvers';
import {
  LONGITUD_MAX_TEXTO_RESENA,
  LONGITUD_MIN_TEXTO_RESENA,
  MENSAJE_PUNTAJE_RESENA,
  MENSAJE_TEXTO_LARGO_RESENA,
  MENSAJE_TEXTO_VACIO_RESENA,
  PUNTAJE_MAX_RESENA,
  PUNTAJE_MIN_RESENA,
  aResena,
  crearResena,
  listarResenas,
  sanitizarTexto,
} from '../../src/services/comentarios.service';
import type { Comentario } from '../../src/tipos';
import { ErrorValidacion } from '../../src/validacion';

function capturarErrorGraphQL(accion: () => unknown): GraphQLError {
  let capturado: unknown;
  try {
    accion();
  } catch (err) {
    capturado = err;
  }
  expect(capturado).toBeInstanceOf(GraphQLError);
  if (!(capturado instanceof GraphQLError)) {
    throw new Error('Se esperaba un GraphQLError.');
  }
  return capturado;
}

describe('016 — Nivel Unitario: servicio de reseñas, aResena, sanitizarTexto y esquemaCrearResena', () => {
  beforeEach(async () => {
    await db.query('DELETE FROM comentarios');
  });

  afterEach(async () => {
    await db.query('DELETE FROM comentarios');
  });

  it('CA-14: aResena devuelve null ante filas con columnas NULL y transforma filas validas a formato Resena', async () => {
    const fecha = new Date('2026-05-01T12:30:00.000Z');

    const sinAutor: Comentario = {
      id: 1,
      autor: null,
      texto: 'Buen café',
      calificacion: 5,
      creado_en: fecha,
    };
    const sinTexto: Comentario = {
      id: 2,
      autor: 'valentina',
      texto: null,
      calificacion: 4,
      creado_en: fecha,
    };
    const sinCalificacion: Comentario = {
      id: 3,
      autor: 'valentina',
      texto: 'Buen café',
      calificacion: null,
      creado_en: fecha,
    };
    const sinFecha: Comentario = {
      id: 4,
      autor: 'valentina',
      texto: 'Buen café',
      calificacion: 5,
      creado_en: null as unknown as Date,
    };
    const valida: Comentario = {
      id: 42,
      autor: 'valentina',
      texto: 'Excelente espresso',
      calificacion: 5,
      creado_en: fecha,
    };

    expect(aResena(sinAutor)).toBeNull();
    expect(aResena(sinTexto)).toBeNull();
    expect(aResena(sinCalificacion)).toBeNull();
    expect(aResena(sinFecha)).toBeNull();
    expect(aResena(valida)).toEqual({
      id: '42',
      autor: 'valentina',
      texto: 'Excelente espresso',
      puntaje: 5,
      creadaEn: '2026-05-01T12:30:00.000Z',
    });

    await db.query(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4)',
      ['ana', 'Primera reseña válida', 4, fecha]
    );
    await db.query(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4)',
      [null, 'Fila histórica incompleta', 3, fecha]
    );

    const listado = await listarResenas();
    expect(listado).toHaveLength(1);
    expect(listado[0]).toEqual({
      id: expect.any(String),
      autor: 'ana',
      texto: 'Primera reseña válida',
      puntaje: 4,
      creadaEn: '2026-05-01T12:30:00.000Z',
    });
  });

  it('CA-10: crearResena en el servicio guarda HTML crudo y mantiene trim y limpieza de caracteres de control', async () => {
    const entrada = '  <script>alert("xss")</script>\u0000 Excelente espresso\u0007  ';
    const esperado = '<script>alert("xss")</script> Excelente espresso';

    expect(sanitizarTexto(entrada)).toBe(esperado);

    const creada = await crearResena({
      autor: 'cliente',
      texto: entrada,
      puntaje: 5,
    });

    expect(typeof creada.id).toBe('string');
    expect(creada.id.length).toBeGreaterThan(0);
    expect(creada.autor).toBe('cliente');
    expect(creada.texto).toBe(esperado);
    expect(creada.puntaje).toBe(5);
    expect(new Date(creada.creadaEn).toISOString()).toBe(creada.creadaEn);

    const { rows } = await db.query<{ autor: string; texto: string; calificacion: number }>(
      'SELECT autor, texto, calificacion FROM comentarios WHERE id = $1',
      [Number(creada.id)]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      autor: 'cliente',
      texto: esperado,
      calificacion: 5,
    });
  });

  it('CA-4: crearResena en el servicio lanza ErrorValidacion como defensa cuando el texto solo tiene caracteres de control', async () => {
    let capturado: unknown;
    try {
      await crearResena({
        autor: 'cliente',
        texto: '\u0000\u0007\u001F',
        puntaje: 5,
      });
    } catch (err) {
      capturado = err;
    }

    expect(capturado).toBeInstanceOf(ErrorValidacion);
    if (capturado instanceof ErrorValidacion) {
      expect(capturado.message).toBe('El texto de la reseña no puede estar vacío.');
    }

    const { rows } = await db.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM comentarios'
    );
    expect(rows[0]?.total).toBe(0);
  });

  it('CA-2: esquemaCrearResena rechaza texto vacio con mensaje en castellano', () => {
    expect(MENSAJE_TEXTO_VACIO_RESENA).toBe('El texto de la reseña no puede estar vacío.');

    const error = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: '', puntaje: 5 })
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toBe(MENSAJE_TEXTO_VACIO_RESENA);
  });

  it('CA-3: esquemaCrearResena rechaza texto de solo espacios como vacio', () => {
    const error = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: '   \t\n  ', puntaje: 5 })
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toBe('El texto de la reseña no puede estar vacío.');
  });

  it('CA-4: esquemaCrearResena rechaza texto de solo caracteres de control como vacio tras sanitizarTexto', () => {
    const error = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: '\u0000\u0007\u001F', puntaje: 5 })
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toBe('El texto de la reseña no puede estar vacío.');
  });

  it('CA-5: esquemaCrearResena acepta 500 caracteres exactos, 500 con espacios extremos y 500 con caracter de control', () => {
    expect(LONGITUD_MIN_TEXTO_RESENA).toBe(1);
    expect(LONGITUD_MAX_TEXTO_RESENA).toBe(500);
    expect(PUNTAJE_MIN_RESENA).toBe(1);
    expect(PUNTAJE_MAX_RESENA).toBe(5);

    const textoExacto = 'a'.repeat(500);
    const variantes = [textoExacto, ` ${textoExacto}`, `${textoExacto}\u0000`];

    for (const texto of variantes) {
      const validado = validarConZod(esquemaCrearResena, { texto, puntaje: 5 });
      expect(validado.texto).toBe(textoExacto);
      expect(validado.texto.length).toBe(500);
      expect(validado.puntaje).toBe(5);
    }
  });

  it('CA-6: esquemaCrearResena rechaza 501 caracteres en unidades UTF-16', () => {
    expect(MENSAJE_TEXTO_LARGO_RESENA).toBe(
      'El texto de la reseña no puede superar los 500 caracteres.'
    );

    const errorAscii = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: 'a'.repeat(501), puntaje: 5 })
    );
    expect(errorAscii.extensions.code).toBe('BAD_USER_INPUT');
    expect(errorAscii.message).toBe(MENSAJE_TEXTO_LARGO_RESENA);

    const textoUtf16 = `${'a'.repeat(499)}😀`;
    expect(textoUtf16.length).toBe(501);
    const errorUtf16 = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: textoUtf16, puntaje: 5 })
    );
    expect(errorUtf16.extensions.code).toBe('BAD_USER_INPUT');
    expect(errorUtf16.message).toBe(MENSAJE_TEXTO_LARGO_RESENA);
  });

  it('CA-7: esquemaCrearResena rechaza puntaje 0', () => {
    expect(MENSAJE_PUNTAJE_RESENA).toBe('El puntaje debe ser un número entero entre 1 y 5.');

    const error = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: 'Muy buen café', puntaje: 0 })
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toBe(MENSAJE_PUNTAJE_RESENA);
  });

  it('CA-8: esquemaCrearResena rechaza puntaje 6', () => {
    const error = capturarErrorGraphQL(() =>
      validarConZod(esquemaCrearResena, { texto: 'Muy buen café', puntaje: 6 })
    );

    expect(error.extensions.code).toBe('BAD_USER_INPUT');
    expect(error.message).toBe('El puntaje debe ser un número entero entre 1 y 5.');
  });
});
