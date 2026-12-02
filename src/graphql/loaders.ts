/**
 * Fábrica de instancias DataLoader por petición HTTP.
 *
 * Nunca se comparten entre peticiones distintas para evitar fugas de caché
 * entre sesiones de diferentes usuarios. Los cargadores concretos de dominio
 * se incorporan en la especificación 003 (Sin N+1).
 */
export interface LoadersGraphQL {
  readonly creadoEnMs: number;
}

export function crearLoaders(): LoadersGraphQL {
  return {
    creadoEnMs: Date.now(),
  };
}
