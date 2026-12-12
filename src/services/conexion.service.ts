import { spawn } from 'node:child_process';
import { ErrorValidacion } from '../validacion';

export const HOSTS_PERMITIDOS = [
  '127.0.0.1',
  'localhost',
  'google.com',
  '8.8.8.8',
] as const;

export const TIMEOUT_PING_MS = 5000;
export const MENSAJE_HOST_NO_PERMITIDO = 'El host indicado no está permitido.';

export type EjecutorSpawn = typeof spawn;

/**
 * Comprueba conectividad contra un host de la lista blanca cerrada ejecutando
 * `ping` sin shell (`shell: false`) y con timeout acotado (Falla #20 del TP4).
 */
export function probarConexion(
  host: string,
  ejecutor: EjecutorSpawn = spawn
): Promise<boolean> {
  if (!(HOSTS_PERMITIDOS as readonly string[]).includes(host)) {
    return Promise.reject(new ErrorValidacion(MENSAJE_HOST_NO_PERMITIDO));
  }

  return new Promise<boolean>((resolve) => {
    const proc = ejecutor('ping', ['-c', '3', host], { shell: false });
    let finalizado = false;

    const cerrar = (resultado: boolean): void => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(timer);
      resolve(resultado);
    };

    const timer = setTimeout(() => {
      proc.kill();
      cerrar(false);
    }, TIMEOUT_PING_MS);

    proc.on('error', () => cerrar(false));
    proc.on('close', (code) => cerrar(code === 0));
  });
}
