import { errorDemasiadasPeticiones } from './errores';

export const MAX_INTENTOS_LOGIN_CUENTA = 5;
export const MAX_INTENTOS_LOGIN_IP = 10;
export const VENTANA_LOGIN_MS = 15 * 60 * 1000;
export const MENSAJE_DEMASIADOS_INTENTOS_LOGIN =
  'Demasiados intentos de inicio de sesión. Intentá nuevamente más tarde.';

export interface SolicitudConIp {
  readonly ip?: string;
  readonly socket?: {
    readonly remoteAddress?: string;
  };
}

interface RegistroIntentos {
  readonly cantidad: number;
  readonly venceEnMs: number;
}

const intentosPorCuenta = new Map<string, RegistroIntentos>();
const intentosPorIp = new Map<string, RegistroIntentos>();

function normalizarCuenta(usuario: string): string {
  return usuario.trim().toLowerCase();
}

function obtenerCantidadVigente(
  mapa: Map<string, RegistroIntentos>,
  clave: string,
  ahoraMs: number
): number {
  const registro = mapa.get(clave);
  if (!registro) return 0;

  if (ahoraMs >= registro.venceEnMs) {
    mapa.delete(clave);
    return 0;
  }

  return registro.cantidad;
}

function incrementarRegistro(
  mapa: Map<string, RegistroIntentos>,
  clave: string,
  ahoraMs: number
): void {
  const actual = mapa.get(clave);
  if (!actual || ahoraMs >= actual.venceEnMs) {
    mapa.set(clave, {
      cantidad: 1,
      venceEnMs: ahoraMs + VENTANA_LOGIN_MS,
    });
    return;
  }

  mapa.set(clave, {
    cantidad: actual.cantidad + 1,
    venceEnMs: actual.venceEnMs,
  });
}

/**
 * Obtiene la IP de la conexión desde Express/socket sin leer `X-Forwarded-For`
 * crudo, evitando que un atacante falsifique su origen rotando cabeceras.
 */
export function obtenerIpCliente(req?: SolicitudConIp): string | null {
  if (!req) return null;
  const ip = req.ip?.trim() || req.socket?.remoteAddress?.trim();
  return ip ? ip : null;
}

/**
 * Verifica antes de consultar PostgreSQL o `bcrypt.compare` si la cuenta o la
 * IP cliente alcanzaron su tope de fallos dentro de la ventana activa.
 */
export function verificarRateLimitLogin(
  usuario: string,
  ip: string | null,
  ahoraMs = Date.now()
): void {
  const claveCuenta = normalizarCuenta(usuario);
  const fallosCuenta = claveCuenta
    ? obtenerCantidadVigente(intentosPorCuenta, claveCuenta, ahoraMs)
    : 0;

  if (fallosCuenta >= MAX_INTENTOS_LOGIN_CUENTA) {
    throw errorDemasiadasPeticiones(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
  }

  if (ip) {
    const fallosIp = obtenerCantidadVigente(intentosPorIp, ip, ahoraMs);
    if (fallosIp >= MAX_INTENTOS_LOGIN_IP) {
      throw errorDemasiadasPeticiones(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    }
  }
}

/**
 * Registra un fallo individual de `Mutation.login` tanto para la cuenta
 * objetivo como para la IP cliente.
 */
export function registrarFalloRateLimitLogin(
  usuario: string,
  ip: string | null,
  ahoraMs = Date.now()
): void {
  const claveCuenta = normalizarCuenta(usuario);
  if (claveCuenta) {
    incrementarRegistro(intentosPorCuenta, claveCuenta, ahoraMs);
  }

  if (ip) {
    incrementarRegistro(intentosPorIp, ip, ahoraMs);
  }
}

/** Reinicia el contador de fallos de una cuenta tras un inicio de sesión exitoso. */
export function limpiarFallosCuentaLogin(usuario: string): void {
  const claveCuenta = normalizarCuenta(usuario);
  if (claveCuenta) {
    intentosPorCuenta.delete(claveCuenta);
  }
}

/** Limpia ambos mapas en memoria para aislar ejecuciones de tests. */
export function reiniciarRateLimitLogin(): void {
  intentosPorCuenta.clear();
  intentosPorIp.clear();
}
