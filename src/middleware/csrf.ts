import { randomBytes } from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { leerCookies, obtenerSesion } from './sesion';

function obtenerTokenDeSesion(req: Request): string | undefined {
  const sesion = obtenerSesion(req);
  if (!sesion) return undefined;
  return sesion.csrfToken;
}

export function generarTokenCsrf(req: Request, res: Response, next: NextFunction): void {
  const sesion = obtenerSesion(req);
  if (sesion && !sesion.csrfToken) {
    sesion.csrfToken = randomBytes(32).toString('hex');
  }
  next();
}

export function obtenerTokenCsrf(req: Request, res: Response): void {
  const sesion = obtenerSesion(req);

  if (!sesion) {
    const tempToken = randomBytes(32).toString('hex');
    res.cookie('csrf_temp', tempToken, { httpOnly: true, sameSite: 'lax' });
    res.json({ csrfToken: tempToken });
    return;
  }

  if (!sesion.csrfToken) {
    sesion.csrfToken = randomBytes(32).toString('hex');
  }
  res.json({ csrfToken: sesion.csrfToken });
}

export function validarCsrf(req: Request, res: Response, next: NextFunction): void {
  const metodo = req.method.toUpperCase();

  if (['GET', 'HEAD', 'OPTIONS'].includes(metodo) || req.path === '/api/auth/login') {
    next();
    return;
  }

  const cuerpo = req.body as Record<string, unknown> | undefined;
  const tokenCuerpo = typeof cuerpo?._csrf === 'string' ? cuerpo._csrf : undefined;
  const tokenEnviado = tokenCuerpo || req.header('X-CSRF-Token');
  const tokenSesion = obtenerTokenDeSesion(req);

  const cookies = leerCookies(req);
  const tempToken = cookies.csrf_temp;

  const esValido =
    Boolean(tokenSesion && tokenEnviado === tokenSesion) ||
    Boolean(!tokenSesion && tempToken && tokenEnviado === tempToken);

  if (!esValido) {
    res.status(403).json({ error: 'Token CSRF inválido' });
    return;
  }

  const origen = req.header('Origin') || req.header('Referer');
  if (origen) {
    const permitido =
      process.env.APP_ORIGIN || `http://localhost:${process.env.APP_PORT || 8090}`;
    if (!origen.startsWith(permitido)) {
      res.status(403).json({ error: 'Origen no permitido' });
      return;
    }
  }

  next();
}
