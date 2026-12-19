import type { Request, Response } from 'express';
import { obtenerSesion } from '../middleware/sesion';
import type { UsuarioSesion } from '../tipos';
import { crearLoaders, type LoadersGraphQL } from './loaders';

export interface ContextoGraphQL {
  readonly req?: Request;
  readonly res?: Response;
  readonly usuario: UsuarioSesion | null;
  readonly loaders: LoadersGraphQL;
}

/**
 * Construye el contexto de GraphQL por cada petición HTTP leyendo el usuario
 * desde la cookie `sid` gestionada por `src/middleware/sesion.ts` e instanciando
 * DataLoaders frescos.
 */
export function crearContexto(req: Request, res: Response): ContextoGraphQL {
  const sesion = obtenerSesion(req);
  return {
    req,
    res,
    usuario: sesion ? sesion.usuario : null,
    loaders: crearLoaders(),
  };
}
