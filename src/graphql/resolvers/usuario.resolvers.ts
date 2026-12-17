import { z } from 'zod';
import { crearSesion, destruirSesion } from '../../middleware/sesion';
import * as usuariosService from '../../services/usuarios.service';
import type { Rol as RolDominio, Usuario as UsuarioDominio } from '../../tipos';
import type { ContextoGraphQL } from '../contexto';
import { errorNoAutenticado, validarConZod } from '../errores';
import {
  limpiarFallosCuentaLogin,
  obtenerIpCliente,
  registrarFalloRateLimitLogin,
  verificarRateLimitLogin,
} from '../rate-limit';
import { esEntornoProduccion } from '../seguridad';
import type {
  Resolvers,
  Rol as RolGraphQL,
  Usuario as UsuarioGraphQL,
} from '../generated/types';

export const LONGITUD_MAX_USUARIO_LOGIN = 100;
export const LONGITUD_MAX_CONTRASENA_LOGIN = 200;

export const MENSAJE_CAMPOS_REQUERIDOS_LOGIN = 'Debés ingresar usuario y contraseña.';
export const MENSAJE_USUARIO_LARGO_LOGIN = 'El usuario no puede superar los 100 caracteres.';
export const MENSAJE_CONTRASENA_LARGA_LOGIN =
  'La contraseña no puede superar los 200 caracteres.';
export const MENSAJE_CREDENCIALES_INVALIDAS = 'Usuario o contraseña incorrectos.';

const MAPA_ROL_GRAPHQL: Readonly<Record<RolDominio, RolGraphQL>> = {
  admin: 'ADMIN',
  barista: 'BARISTA',
  mozo: 'MOZO',
  cliente: 'CLIENTE',
};

export function mapearRolAGraphQL(rol: RolDominio): RolGraphQL {
  return MAPA_ROL_GRAPHQL[rol];
}

export function aUsuarioGraphQL(
  usuario: Pick<UsuarioDominio, 'id' | 'username' | 'rol'>
): UsuarioGraphQL {
  return {
    id: String(usuario.id),
    usuario: usuario.username,
    rol: mapearRolAGraphQL(usuario.rol),
  };
}

/**
 * `usuario` aplica `.trim()`, mientras que `contrasena` conserva espacios
 * significativos para no alterar claves legítimas.
 */
export const esquemaLogin = z.object({
  usuario: z
    .string({
      invalid_type_error: MENSAJE_CAMPOS_REQUERIDOS_LOGIN,
      required_error: MENSAJE_CAMPOS_REQUERIDOS_LOGIN,
    })
    .trim()
    .min(1, MENSAJE_CAMPOS_REQUERIDOS_LOGIN)
    .max(LONGITUD_MAX_USUARIO_LOGIN, MENSAJE_USUARIO_LARGO_LOGIN),
  contrasena: z
    .string({
      invalid_type_error: MENSAJE_CAMPOS_REQUERIDOS_LOGIN,
      required_error: MENSAJE_CAMPOS_REQUERIDOS_LOGIN,
    })
    .min(1, MENSAJE_CAMPOS_REQUERIDOS_LOGIN)
    .max(LONGITUD_MAX_CONTRASENA_LOGIN, MENSAJE_CONTRASENA_LARGA_LOGIN),
});

export const usuarioResolvers: Resolvers<ContextoGraphQL> = {
  Query: {
    yo: (_parent, _args, context) => {
      return context.usuario ? aUsuarioGraphQL(context.usuario) : null;
    },
  },
  Mutation: {
    login: async (_parent, args, context) => {
      const { usuario, contrasena } = validarConZod(esquemaLogin, args);
      const ip = obtenerIpCliente(context.req);

      verificarRateLimitLogin(usuario, ip);

      const autenticado = await usuariosService.autenticar(usuario, contrasena);

      if (!autenticado) {
        registrarFalloRateLimitLogin(usuario, ip);
        throw errorNoAutenticado(MENSAJE_CREDENCIALES_INVALIDAS);
      }

      limpiarFallosCuentaLogin(usuario);

      if (context.req && context.res) {
        crearSesion(context.req, context.res, {
          id: autenticado.id,
          username: autenticado.username,
          rol: autenticado.rol,
          nombre: autenticado.nombre,
        });
      }

      return aUsuarioGraphQL(autenticado);
    },
    logout: (_parent, _args, context) => {
      if (context.req) {
        destruirSesion(context.req);
      }

      if (context.res) {
        context.res.clearCookie('sid', {
          path: '/',
          httpOnly: true,
          secure: esEntornoProduccion(),
          sameSite: 'lax',
        });
      }

      return true;
    },
  },
};
