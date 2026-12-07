import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import type { Rol, UsuarioSesion } from '../../src/tipos';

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

interface ResenaGraphQL {
  id: string;
  autor: string;
  texto: string;
  puntaje: number;
  creadaEn: string;
}

function esResenaGraphQL(valor: unknown): valor is ResenaGraphQL {
  if (typeof valor !== 'object' || valor === null) return false;
  const registro = valor as Record<string, unknown>;
  return (
    typeof registro.id === 'string' &&
    typeof registro.autor === 'string' &&
    typeof registro.texto === 'string' &&
    typeof registro.puntaje === 'number' &&
    typeof registro.creadaEn === 'string'
  );
}

function construirContexto(usuario: ContextoGraphQL['usuario'] = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

function usuarioAutenticado(rol: Rol = 'cliente', username = 'valentina'): UsuarioSesion {
  return {
    id: 10,
    username,
    rol,
    nombre: 'Usuario de Prueba',
  };
}

describe('016 — Nivel Resolvers: Query.resenas y Mutation.crearResena con executeOperation', () => {
  beforeEach(async () => {
    await db.query('DELETE FROM comentarios');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.query('DELETE FROM comentarios');
  });

  it('CA-1: crearResena rechaza usuario anonimo con UNAUTHENTICATED incluso con datos invalidos', async () => {
    const servidor = crearServidorApollo();
    const espiaQuery = vi.spyOn(db, 'query');

    const respuesta = await servidor.executeOperation(
      {
        query: 'mutation CrearResena($texto: String!, $puntaje: Int!) { crearResena(texto: $texto, puntaje: $puntaje) { id } }',
        variables: { texto: '', puntaje: 0 },
      },
      { contextValue: construirContexto(null) }
    );

    expect(espiaQuery).not.toHaveBeenCalled();
    espiaQuery.mockRestore();

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('UNAUTHENTICATED');
      expect(primerError?.message).toBe('Necesitás iniciar sesión para realizar esta operación.');
    }

    const { rows } = await db.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM comentarios'
    );
    expect(rows[0]?.total).toBe(0);
  });

  it('CA-2: crearResena rechaza texto vacio con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: '', puntaje: 5 },
      },
      { contextValue: construirContexto(usuarioAutenticado('cliente')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe('El texto de la reseña no puede estar vacío.');
    }
  });

  it('CA-3: crearResena rechaza texto de solo espacios con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: '   \t\n  ', puntaje: 5 },
      },
      { contextValue: construirContexto(usuarioAutenticado('barista')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe('El texto de la reseña no puede estar vacío.');
    }
  });

  it('CA-4: crearResena rechaza texto de solo caracteres de control con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: '\u0000\u0007\u001F', puntaje: 5 },
      },
      { contextValue: construirContexto(usuarioAutenticado('mozo')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe('El texto de la reseña no puede estar vacío.');
    }
  });

  it('CA-5: crearResena acepta 500 caracteres exactos, con espacio inicial y con caracter de control', async () => {
    const servidor = crearServidorApollo();
    const textoExacto = 'a'.repeat(500);
    const variantes = [textoExacto, ` ${textoExacto}`, `${textoExacto}\u0000`];

    for (const texto of variantes) {
      const respuesta = await servidor.executeOperation(
        {
          query: MUTACION_CREAR_RESENA,
          variables: { texto, puntaje: 5 },
        },
        { contextValue: construirContexto(usuarioAutenticado('cliente', 'lucia')) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.errors).toBeUndefined();
        const creada = respuesta.body.singleResult.data?.crearResena;
        expect(esResenaGraphQL(creada)).toBe(true);
        if (esResenaGraphQL(creada)) {
          expect(creada.texto).toBe(textoExacto);
          expect(creada.texto.length).toBe(500);
          expect(creada.puntaje).toBe(5);
          expect(creada.autor).toBe('lucia');
        }
      }
    }
  });

  it('CA-6: crearResena rechaza texto de 501 caracteres con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'a'.repeat(501), puntaje: 5 },
      },
      { contextValue: construirContexto(usuarioAutenticado('admin')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe(
        'El texto de la reseña no puede superar los 500 caracteres.'
      );
    }
  });

  it('CA-7: crearResena rechaza puntaje 0 con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Muy buen café', puntaje: 0 },
      },
      { contextValue: construirContexto(usuarioAutenticado('cliente')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe('El puntaje debe ser un número entero entre 1 y 5.');
    }
  });

  it('CA-8: crearResena rechaza puntaje 6 con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Muy buen café', puntaje: 6 },
      },
      { contextValue: construirContexto(usuarioAutenticado('cliente')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(primerError?.message).toBe('El puntaje debe ser un número entero entre 1 y 5.');
    }
  });

  it('CA-9: crearResena rechaza puntaje decimal por variable con BAD_USER_INPUT', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CREAR_RESENA,
        variables: { texto: 'Rico', puntaje: 4.5 },
      },
      { contextValue: construirContexto(usuarioAutenticado('cliente')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
    }
  });

  it('CA-10: crearResena persiste texto con script crudo y permite cualquier rol autenticado', async () => {
    const servidor = crearServidorApollo();
    const textoConScript = '<script>alert("xss")</script> Excelente espresso';
    const roles: readonly Rol[] = ['cliente', 'barista', 'mozo', 'admin'];

    for (const rol of roles) {
      const username = `usuario_${rol}`;
      const respuesta = await servidor.executeOperation(
        {
          query: MUTACION_CREAR_RESENA,
          variables: { texto: textoConScript, puntaje: 5 },
        },
        { contextValue: construirContexto(usuarioAutenticado(rol, username)) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.errors).toBeUndefined();
        const creada = respuesta.body.singleResult.data?.crearResena;
        expect(esResenaGraphQL(creada)).toBe(true);
        if (esResenaGraphQL(creada)) {
          expect(creada.autor).toBe(username);
          expect(creada.texto).toBe(textoConScript);
          expect(creada.puntaje).toBe(5);
        }
      }
    }

    const { rows } = await db.query<{ autor: string; texto: string }>(
      'SELECT autor, texto FROM comentarios ORDER BY id ASC'
    );
    expect(rows).toHaveLength(4);
    expect(rows.every((fila) => fila.texto === textoConScript)).toBe(true);
  });

  it('CA-12: crearResena rechaza argumento inline autor con GRAPHQL_VALIDATION_FAILED', async () => {
    const servidor = crearServidorApollo();

    const respuesta = await servidor.executeOperation(
      {
        query:
          'mutation { crearResena(autor: "impostor", texto: "Excelente", puntaje: 5) { id } }',
      },
      { contextValue: construirContexto(usuarioAutenticado('cliente')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      const primerError = respuesta.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('GRAPHQL_VALIDATION_FAILED');
    }

    const { rows } = await db.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM comentarios'
    );
    expect(rows[0]?.total).toBe(0);
  });

  it('CA-13: Query.resenas es publica y devuelve resenas ordenadas de mas nueva a mas vieja', async () => {
    const servidor = crearServidorApollo();
    const fecha1 = new Date('2026-05-01T10:00:00.000Z');
    const fecha2 = new Date('2026-05-01T11:00:00.000Z');

    const insert1 = await db.query<{ id: number }>(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4) RETURNING id',
      ['ana', 'Primera reseña', 4, fecha1]
    );
    const insert2 = await db.query<{ id: number }>(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4) RETURNING id',
      ['bruno', 'Segunda reseña', 5, fecha2]
    );

    const respuesta = await servidor.executeOperation(
      { query: QUERY_RESENAS },
      { contextValue: construirContexto(null) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.errors).toBeUndefined();
      expect(respuesta.body.singleResult.data).toEqual({
        resenas: [
          {
            id: String(insert2.rows[0].id),
            autor: 'bruno',
            texto: 'Segunda reseña',
            puntaje: 5,
            creadaEn: fecha2.toISOString(),
          },
          {
            id: String(insert1.rows[0].id),
            autor: 'ana',
            texto: 'Primera reseña',
            puntaje: 4,
            creadaEn: fecha1.toISOString(),
          },
        ],
      });
    }
  });

  it('CA-14: Query.resenas omite filas con columnas NULL sin romper el listado', async () => {
    const servidor = crearServidorApollo();
    const fecha = new Date('2026-05-02T09:00:00.000Z');

    const valida = await db.query<{ id: number }>(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4) RETURNING id',
      ['camila', 'Reseña completa', 5, fecha]
    );
    await db.query(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4)',
      [null, 'Sin autor', 4, fecha]
    );
    await db.query(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4)',
      ['diego', null, 4, fecha]
    );
    await db.query(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4)',
      ['elena', 'Sin puntaje', null, fecha]
    );
    await db.query(
      'INSERT INTO comentarios (autor, texto, calificacion, creado_en) VALUES ($1, $2, $3, $4)',
      ['federico', 'Sin fecha', 3, null]
    );

    const respuesta = await servidor.executeOperation(
      { query: QUERY_RESENAS },
      { contextValue: construirContexto(null) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.errors).toBeUndefined();
      expect(respuesta.body.singleResult.data).toEqual({
        resenas: [
          {
            id: String(valida.rows[0].id),
            autor: 'camila',
            texto: 'Reseña completa',
            puntaje: 5,
            creadaEn: fecha.toISOString(),
          },
        ],
      });
    }
  });

  it('CA-15: crearResena crea resenas validas con puntajes limite 1 y 5 devolviendo id string, autor de sesion y creadaEn ISO 8601', async () => {
    const servidor = crearServidorApollo();

    for (const puntaje of [1, 5] as const) {
      const respuesta = await servidor.executeOperation(
        {
          query: MUTACION_CREAR_RESENA,
          variables: { texto: '  Muy buen espresso\u0007  ', puntaje },
        },
        { contextValue: construirContexto(usuarioAutenticado('cliente', 'sofia')) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        expect(respuesta.body.singleResult.errors).toBeUndefined();
        const creada = respuesta.body.singleResult.data?.crearResena;
        expect(esResenaGraphQL(creada)).toBe(true);
        if (esResenaGraphQL(creada)) {
          expect(creada.id.length).toBeGreaterThan(0);
          expect(creada.autor).toBe('sofia');
          expect(creada.texto).toBe('Muy buen espresso');
          expect(creada.puntaje).toBe(puntaje);
          expect(new Date(creada.creadaEn).toISOString()).toBe(creada.creadaEn);
        }
      }
    }
  });
});
