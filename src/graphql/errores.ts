import { GraphQLError } from 'graphql';
import type { ZodType } from 'zod';
import type { Rol as RolDominio, UsuarioSesion } from '../tipos';
import type { ContextoGraphQL } from './contexto';

export type CodigoErrorGraphQL =
  | 'BAD_USER_INPUT'
  | 'NOT_FOUND'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'TOO_MANY_REQUESTS'
  | 'INTERNAL_SERVER_ERROR';

function crearErrorGraphQL(mensaje: string, codigo: CodigoErrorGraphQL): GraphQLError {
  return new GraphQLError(mensaje, {
    extensions: { code: codigo },
  });
}

export function errorEntradaInvalida(mensaje: string): GraphQLError {
  return crearErrorGraphQL(mensaje, 'BAD_USER_INPUT');
}

export function errorNoEncontrado(
  mensaje = 'El recurso solicitado no existe.'
): GraphQLError {
  return crearErrorGraphQL(mensaje, 'NOT_FOUND');
}

export function errorNoAutenticado(
  mensaje = 'Necesitás iniciar sesión para realizar esta operación.'
): GraphQLError {
  return crearErrorGraphQL(mensaje, 'UNAUTHENTICATED');
}

export function errorProhibido(
  mensaje = 'No tenés permisos para realizar esta operación.'
): GraphQLError {
  return crearErrorGraphQL(mensaje, 'FORBIDDEN');
}

export function errorDemasiadasPeticiones(
  mensaje = 'Demasiadas solicitudes. Intentá nuevamente más tarde.'
): GraphQLError {
  return crearErrorGraphQL(mensaje, 'TOO_MANY_REQUESTS');
}

/**
 * Valida entradas desconocidas con un esquema Zod y traduce cualquier fallo a
 * `BAD_USER_INPUT` sin reflejar valores crudos enviados por el cliente.
 */
export function validarConZod<T>(esquema: ZodType<T>, datos: unknown): T {
  const resultado = esquema.safeParse(datos);
  if (!resultado.success) {
    const mensaje = resultado.error.issues[0]?.message || 'Los datos enviados son inválidos.';
    throw errorEntradaInvalida(mensaje);
  }
  return resultado.data;
}

/** Exige sesión activa en el contexto de GraphQL; lanza `UNAUTHENTICATED` si no existe. */
export function exigirAutenticacion(
  contexto: Pick<ContextoGraphQL, 'usuario'>
): UsuarioSesion {
  if (!contexto.usuario) {
    throw errorNoAutenticado();
  }
  return contexto.usuario;
}

/** Exige sesión activa y pertenencia a uno de los roles permitidos. */
export function exigirRol(
  contexto: Pick<ContextoGraphQL, 'usuario'>,
  rolesPermitidos: readonly RolDominio[]
): UsuarioSesion {
  const usuario = exigirAutenticacion(contexto);
  if (!rolesPermitidos.includes(usuario.rol)) {
    throw errorProhibido();
  }
  return usuario;
}
