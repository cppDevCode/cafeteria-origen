/* =============================================================================
   Cafetería Origen — cliente único GraphQL y subida de imágenes del frontend
   Único módulo del frontend autorizado a invocar `fetch`.
   ============================================================================= */

export const ENDPOINT_GRAPHQL = '/graphql';
export const ENDPOINT_IMAGENES_ADMIN = '/api/admin/imagenes';
export const ENDPOINT_CSRF_TOKEN = '/api/csrf-token';

export class ErrorGraphQL extends Error {
  constructor(mensaje, opciones = {}) {
    super(mensaje);
    this.name = 'ErrorGraphQL';
    this.code = opciones.code ?? null;
    this.status = opciones.status ?? null;
    this.errors = Array.isArray(opciones.errors) ? opciones.errors : [];
  }
}

/**
 * Ejecuta una operación GraphQL contra `POST /graphql`.
 * Evalúa tanto errores HTTP como `body.errors` incluso cuando HTTP es 200.
 */
export async function consultar(operacion, variables = {}) {
  if (typeof operacion !== 'string' || operacion.trim().length === 0) {
    throw new ErrorGraphQL('La operación GraphQL es obligatoria.');
  }

  const respuesta = await fetch(ENDPOINT_GRAPHQL, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: operacion,
      variables: variables ?? {},
    }),
  });

  const cuerpo = await respuesta.json().catch(() => null);

  if (cuerpo && Array.isArray(cuerpo.errors) && cuerpo.errors.length > 0) {
    const primero = cuerpo.errors[0];
    const mensaje =
      typeof primero?.message === 'string' && primero.message.trim().length > 0
        ? primero.message
        : 'Ocurrió un error al procesar la solicitud.';
    throw new ErrorGraphQL(mensaje, {
      code: typeof primero?.extensions?.code === 'string' ? primero.extensions.code : null,
      status: respuesta.status,
      errors: cuerpo.errors,
    });
  }

  if (!respuesta.ok) {
    const mensajeHttp =
      cuerpo && typeof cuerpo.error === 'string' && cuerpo.error.trim().length > 0
        ? cuerpo.error
        : 'Error al comunicarse con el servidor.';
    throw new ErrorGraphQL(mensajeHttp, { status: respuesta.status });
  }

  if (!cuerpo || typeof cuerpo !== 'object' || !('data' in cuerpo)) {
    throw new ErrorGraphQL('Respuesta inválida del servidor.', {
      status: respuesta.status,
    });
  }

  return cuerpo.data;
}

async function obtenerTokenCsrfOpcional() {
  try {
    const res = await fetch(ENDPOINT_CSRF_TOKEN, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data && typeof data.csrfToken === 'string' ? data.csrfToken : null;
  } catch {
    return null;
  }
}

/**
 * Helper encapsulado para subir imágenes del panel a `POST /api/admin/imagenes`
 * (única excepción REST de escritura del TP Final).
 */
export async function subirImagenAdmin({ nombre, contenidoBase64 }) {
  const csrfToken = await obtenerTokenCsrfOpcional();
  const headers = { 'Content-Type': 'application/json' };
  if (csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  const respuesta = await fetch(ENDPOINT_IMAGENES_ADMIN, {
    method: 'POST',
    credentials: 'same-origin',
    headers,
    body: JSON.stringify({ nombre, contenidoBase64 }),
  });

  const cuerpo = await respuesta.json().catch(() => null);

  if (!respuesta.ok) {
    const mensaje =
      cuerpo && typeof cuerpo.error === 'string' && cuerpo.error.trim().length > 0
        ? cuerpo.error
        : 'No se pudo subir la imagen.';
    throw new ErrorGraphQL(mensaje, { status: respuesta.status });
  }

  return cuerpo;
}
