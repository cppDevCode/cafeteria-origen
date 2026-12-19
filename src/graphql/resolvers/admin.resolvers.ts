import { z } from 'zod';
import {
  HOSTS_PERMITIDOS,
  MENSAJE_HOST_NO_PERMITIDO,
  probarConexion,
} from '../../services/conexion.service';
import {
  MENSAJE_FECHA_FORMATO,
  MENSAJE_FECHA_INEXISTENTE,
  MENSAJE_RANGO_FECHAS,
  REGEX_FECHA_YYYY_MM_DD,
  esFechaCalendarioValida,
  reportePorOrigen,
} from '../../services/reportes.service';
import * as usuariosService from '../../services/usuarios.service';
import type { Rol as RolDominio } from '../../tipos';
import { ErrorValidacion } from '../../validacion';
import type { ContextoGraphQL } from '../contexto';
import {
  errorEntradaInvalida,
  errorNoEncontrado,
  exigirRol,
  validarConZod,
} from '../errores';
import type { Resolvers, Rol as RolGraphQL } from '../generated/types';
import { esquemaLimiteListado, LIMITE_LISTADO_DEFECTO } from '../seguridad';
import { aUsuarioGraphQL } from './usuario.resolvers';

export const MAX_ID_POSTGRES = 2147483647;
export const MENSAJE_USUARIO_ID_INVALIDO = 'El identificador de usuario es inválido.';
export const MENSAJE_AUTOCAMBIO_ROL = 'No podés modificar tu propio rol.';
export const MENSAJE_USUARIO_NO_ENCONTRADO = 'El usuario solicitado no existe.';
export const MENSAJE_ROL_INVALIDO = 'El rol indicado no es válido.';

const ROLES_ADMIN = ['admin'] as const;

const MAPA_ROL_DOMINIO: Readonly<Record<RolGraphQL, RolDominio>> = {
  ADMIN: 'admin',
  BARISTA: 'barista',
  MOZO: 'mozo',
  CLIENTE: 'cliente',
};

const esquemaFechaOpcional = z
  .string({
    invalid_type_error: MENSAJE_FECHA_FORMATO,
  })
  .regex(REGEX_FECHA_YYYY_MM_DD, MENSAJE_FECHA_FORMATO)
  .refine(esFechaCalendarioValida, MENSAJE_FECHA_INEXISTENTE)
  .nullish()
  .transform((valor) => valor ?? undefined);

export const esquemaReportePorOrigen = z
  .object({
    desde: esquemaFechaOpcional,
    hasta: esquemaFechaOpcional,
  })
  .superRefine((datos, ctx) => {
    if (datos.desde && datos.hasta && datos.desde > datos.hasta) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: MENSAJE_RANGO_FECHAS,
      });
    }
  });

export const esquemaCambiarRol = z.object({
  usuarioId: z
    .string({
      invalid_type_error: MENSAJE_USUARIO_ID_INVALIDO,
      required_error: MENSAJE_USUARIO_ID_INVALIDO,
    })
    .regex(/^[1-9]\d*$/, MENSAJE_USUARIO_ID_INVALIDO)
    .refine((valor) => Number(valor) <= MAX_ID_POSTGRES, MENSAJE_USUARIO_ID_INVALIDO),
  rol: z.enum(['ADMIN', 'BARISTA', 'MOZO', 'CLIENTE'], {
    message: MENSAJE_ROL_INVALIDO,
  }),
});

export const esquemaProbarConexion = z.object({
  host: z
    .string({
      invalid_type_error: MENSAJE_HOST_NO_PERMITIDO,
      required_error: MENSAJE_HOST_NO_PERMITIDO,
    })
    .refine(
      (host) => (HOSTS_PERMITIDOS as readonly string[]).includes(host),
      MENSAJE_HOST_NO_PERMITIDO
    ),
});

export const adminResolvers: Resolvers<ContextoGraphQL> = {
  Query: {
    usuarios: async (_parent, args, context) => {
      exigirRol(context, ROLES_ADMIN);
      const limit = validarConZod(esquemaLimiteListado, args.limit) ?? LIMITE_LISTADO_DEFECTO;
      try {
        const lista = await usuariosService.listar(limit);
        return lista.map(aUsuarioGraphQL);
      } catch (err) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
    reportePorOrigen: async (_parent, args, context) => {
      exigirRol(context, ROLES_ADMIN);
      const { desde, hasta } = validarConZod(esquemaReportePorOrigen, args);
      try {
        return await reportePorOrigen(desde, hasta);
      } catch (err) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
  },
  Mutation: {
    cambiarRol: async (_parent, args, context) => {
      const usuarioAdmin = exigirRol(context, ROLES_ADMIN);
      const { usuarioId, rol } = validarConZod(esquemaCambiarRol, args);
      const idNumerico = Number(usuarioId);

      // Falla #19 del TP4: impedir que un administrador modifique su propio rol
      if (idNumerico === usuarioAdmin.id) {
        throw errorEntradaInvalida(MENSAJE_AUTOCAMBIO_ROL);
      }

      try {
        const actualizado = await usuariosService.actualizar(idNumerico, {
          rol: MAPA_ROL_DOMINIO[rol],
        });
        if (!actualizado) {
          throw errorNoEncontrado(MENSAJE_USUARIO_NO_ENCONTRADO);
        }
        return aUsuarioGraphQL(actualizado);
      } catch (err) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
    probarConexion: async (_parent, args, context) => {
      exigirRol(context, ROLES_ADMIN);
      const { host } = validarConZod(esquemaProbarConexion, args);
      try {
        return await probarConexion(host);
      } catch (err) {
        if (err instanceof ErrorValidacion) {
          throw errorEntradaInvalida(err.message);
        }
        throw err;
      }
    },
  },
};
