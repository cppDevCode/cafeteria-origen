import { z } from 'zod';
import {
  LONGITUD_MAX_TEXTO_RESENA,
  LONGITUD_MIN_TEXTO_RESENA,
  MENSAJE_PUNTAJE_RESENA,
  MENSAJE_TEXTO_LARGO_RESENA,
  MENSAJE_TEXTO_VACIO_RESENA,
  PUNTAJE_MAX_RESENA,
  PUNTAJE_MIN_RESENA,
  crearResena,
  listarResenas,
  sanitizarTexto,
} from '../../services/comentarios.service';
import { ErrorValidacion } from '../../validacion';
import type { ContextoGraphQL } from '../contexto';
import {
  errorEntradaInvalida,
  exigirAutenticacion,
  validarConZod,
} from '../errores';
import type { Resolvers } from '../generated/types';
import { esquemaLimiteListado, LIMITE_LISTADO_DEFECTO } from '../seguridad';

export const esquemaCrearResena = z.object({
  texto: z
    .string({
      invalid_type_error: MENSAJE_TEXTO_VACIO_RESENA,
      required_error: MENSAJE_TEXTO_VACIO_RESENA,
    })
    .transform(sanitizarTexto)
    .pipe(
      z
        .string()
        .min(LONGITUD_MIN_TEXTO_RESENA, MENSAJE_TEXTO_VACIO_RESENA)
        .max(LONGITUD_MAX_TEXTO_RESENA, MENSAJE_TEXTO_LARGO_RESENA)
    ),
  puntaje: z
    .number({
      invalid_type_error: MENSAJE_PUNTAJE_RESENA,
      required_error: MENSAJE_PUNTAJE_RESENA,
    })
    .int(MENSAJE_PUNTAJE_RESENA)
    .min(PUNTAJE_MIN_RESENA, MENSAJE_PUNTAJE_RESENA)
    .max(PUNTAJE_MAX_RESENA, MENSAJE_PUNTAJE_RESENA),
});

export const resenaResolvers: Resolvers<ContextoGraphQL> = {
  Query: {
    resenas: async (_parent, args) => {
      const limit = validarConZod(esquemaLimiteListado, args.limit) ?? LIMITE_LISTADO_DEFECTO;
      return listarResenas(limit);
    },
  },
  Mutation: {
    crearResena: async (_parent, args, context) => {
      const usuario = exigirAutenticacion(context);
      const { texto, puntaje } = validarConZod(esquemaCrearResena, args);

      try {
        return await crearResena({
          autor: usuario.username,
          texto,
          puntaje,
        });
      } catch (err) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
  },
};
