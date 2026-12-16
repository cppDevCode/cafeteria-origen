import * as db from '../db';
import type { Resena } from '../graphql/generated/types';
import {
  MAX_LIMITE_LISTADO,
  MENSAJE_LIMITE_LISTADO,
  MIN_LIMITE_LISTADO,
} from '../graphql/seguridad';
import type { Comentario } from '../tipos';
import {
  esTextoValido,
  esEnteroEnRango,
  ErrorValidacion,
} from '../validacion';

/** Datos de una reseña nueva, tal como llegan en el cuerpo de la petición REST heredada. */
export interface NuevoComentario {
  autor: string;
  texto: string;
  calificacion: number;
}

/** Datos validados para crear una reseña desde GraphQL. */
export interface NuevaResena {
  autor: string;
  texto: string;
  puntaje: number;
}

const LONGITUD_MIN_AUTOR = 1;
const LONGITUD_MAX_AUTOR = 100;
const LONGITUD_MIN_TEXTO = 1;
const LONGITUD_MAX_TEXTO = 1000;

export const LONGITUD_MIN_TEXTO_RESENA = 1;
export const LONGITUD_MAX_TEXTO_RESENA = 500;
export const PUNTAJE_MIN_RESENA = 1;
export const PUNTAJE_MAX_RESENA = 5;

export const MENSAJE_TEXTO_VACIO_RESENA = 'El texto de la reseña no puede estar vacío.';
export const MENSAJE_TEXTO_LARGO_RESENA =
  'El texto de la reseña no puede superar los 500 caracteres.';
export const MENSAJE_PUNTAJE_RESENA = 'El puntaje debe ser un número entero entre 1 y 5.';

/**
 * Servicio de comentarios / reseñas de la cafetería.
 *
 * Valida longitud, rango y formato en el servidor antes de persistir cada reseña.
 */

/** Elimina caracteres de control no imprimibles y recorta espacios extremos. */
export function sanitizarTexto(valor: string): string {
  return valor
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

/**
 * Convierte una fila de `comentarios` al tipo GraphQL `Resena`.
 * Devuelve `null` si alguna columna obligatoria es `NULL` para preservar la
 * no-nulabilidad de `[Resena!]!` ante filas históricas incompletas.
 */
export function aResena(fila: Comentario): Resena | null {
  if (
    fila.autor === null ||
    fila.texto === null ||
    fila.calificacion === null ||
    !(fila.creado_en instanceof Date)
  ) {
    return null;
  }

  return {
    id: String(fila.id),
    autor: fila.autor,
    texto: fila.texto,
    puntaje: fila.calificacion,
    creadaEn: fila.creado_en.toISOString(),
  };
}

/** Lista las reseñas públicas válidas ordenadas de la más nueva a la más vieja. */
export async function listarResenas(limit?: number): Promise<Resena[]> {
  if (limit !== undefined && !esEnteroEnRango(limit, MIN_LIMITE_LISTADO, MAX_LIMITE_LISTADO)) {
    throw new ErrorValidacion(MENSAJE_LIMITE_LISTADO);
  }

  const { rows } =
    limit !== undefined
      ? await db.query<Comentario>(
          `SELECT * FROM comentarios
            WHERE autor IS NOT NULL
              AND texto IS NOT NULL
              AND calificacion IS NOT NULL
              AND creado_en IS NOT NULL
            ORDER BY id DESC
            LIMIT $1`,
          [limit]
        )
      : await db.query<Comentario>('SELECT * FROM comentarios ORDER BY id DESC');

  return rows.flatMap((fila) => {
    const resena = aResena(fila);
    return resena ? [resena] : [];
  });
}

/**
 * Crea una reseña desde GraphQL preservando HTML crudo (el escape seguro
 * corresponde al cliente con `textContent`) y aplicando recorte y limpieza de
 * caracteres de control como defensa en profundidad.
 */
export async function crearResena({ autor, texto, puntaje }: NuevaResena): Promise<Resena> {
  if (!esTextoValido(autor, LONGITUD_MIN_AUTOR, LONGITUD_MAX_AUTOR)) {
    throw new ErrorValidacion(
      `El autor debe tener entre ${LONGITUD_MIN_AUTOR} y ${LONGITUD_MAX_AUTOR} caracteres.`
    );
  }

  if (typeof texto !== 'string') {
    throw new ErrorValidacion(MENSAJE_TEXTO_VACIO_RESENA);
  }

  const textoSanitizado = sanitizarTexto(texto);

  if (textoSanitizado.length < LONGITUD_MIN_TEXTO_RESENA) {
    throw new ErrorValidacion(MENSAJE_TEXTO_VACIO_RESENA);
  }

  if (textoSanitizado.length > LONGITUD_MAX_TEXTO_RESENA) {
    throw new ErrorValidacion(MENSAJE_TEXTO_LARGO_RESENA);
  }

  if (!esEnteroEnRango(puntaje, PUNTAJE_MIN_RESENA, PUNTAJE_MAX_RESENA)) {
    throw new ErrorValidacion(MENSAJE_PUNTAJE_RESENA);
  }

  const { rows } = await db.query<Comentario>(
    `INSERT INTO comentarios (autor, texto, calificacion)
      VALUES ($1, $2, $3)
    RETURNING *`,
    [autor.trim(), textoSanitizado, puntaje]
  );

  const fila = rows[0];
  const resena = fila ? aResena(fila) : null;
  if (!resena) {
    throw new Error('No se pudo construir la reseña creada.');
  }

  return resena;
}

/**
 * Lista todos los comentarios, del más nuevo al más viejo.
 *
 * @deprecated Usar `listarResenas()`; se elimina junto con `src/routes/comentarios.routes.ts` en la rama `020`.
 */
export async function listar(): Promise<Comentario[]> {
  const { rows } = await db.query<Comentario>(
    'SELECT * FROM comentarios ORDER BY id DESC'
  );
  return rows;
}

/**
 * Crea un comentario validando longitud, rango y formato en el servidor.
 *
 * @deprecated Usar `crearResena()`; se elimina junto con `src/routes/comentarios.routes.ts` en la rama `020`.
 */
export async function crear({ autor, texto, calificacion }: NuevoComentario): Promise<Comentario> {
  if (!esTextoValido(autor, LONGITUD_MIN_AUTOR, LONGITUD_MAX_AUTOR)) {
    throw new ErrorValidacion(
      `El autor debe tener entre ${LONGITUD_MIN_AUTOR} y ${LONGITUD_MAX_AUTOR} caracteres.`
    );
  }

  if (!esTextoValido(texto, LONGITUD_MIN_TEXTO, LONGITUD_MAX_TEXTO)) {
    throw new ErrorValidacion(
      `El comentario debe tener entre ${LONGITUD_MIN_TEXTO} y ${LONGITUD_MAX_TEXTO} caracteres.`
    );
  }

  if (!esEnteroEnRango(calificacion, 1, 5)) {
    throw new ErrorValidacion('La calificación debe ser un entero entre 1 y 5.');
  }

  const autorSanitizado = sanitizarTexto(autor);
  const textoSanitizado = sanitizarTexto(texto);

  if (
    autorSanitizado.length < LONGITUD_MIN_AUTOR ||
    autorSanitizado.length > LONGITUD_MAX_AUTOR
  ) {
    throw new ErrorValidacion(
      `El autor debe tener entre ${LONGITUD_MIN_AUTOR} y ${LONGITUD_MAX_AUTOR} caracteres.`
    );
  }

  if (
    textoSanitizado.length < LONGITUD_MIN_TEXTO ||
    textoSanitizado.length > LONGITUD_MAX_TEXTO
  ) {
    throw new ErrorValidacion(
      `El comentario debe tener entre ${LONGITUD_MIN_TEXTO} y ${LONGITUD_MAX_TEXTO} caracteres.`
    );
  }

  if (/<\/?[a-z][^>]*>/i.test(autorSanitizado) || /<\/?[a-z][^>]*>/i.test(textoSanitizado)) {
    throw new ErrorValidacion('El comentario no puede contener etiquetas HTML.');
  }

  const { rows } = await db.query<Comentario>(
    `INSERT INTO comentarios (autor, texto, calificacion)
      VALUES ($1, $2, $3)
    RETURNING *`,
    [autorSanitizado, textoSanitizado, calificacion]
  );

  return rows[0];
}

/** Elimina un comentario. */
export async function eliminar(id: number | string): Promise<Comentario | null> {
  const { rows } = await db.query<Comentario>(
    'DELETE FROM comentarios WHERE id = $1 RETURNING *',
    [id]
  );
  return rows[0] || null;
}
