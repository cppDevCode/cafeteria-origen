import express, { type NextFunction, type Request, type Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LIMITE_BODY_GRAPHQL,
  manejarErrorTamanoGraphQL,
  MAX_BYTES_BODY_GRAPHQL,
  MENSAJE_TAMANO_EXCEDIDO_GRAPHQL,
} from '../../src/graphql/seguridad';
import { validarCsrf } from '../../src/middleware/csrf';
import { manejadorErrores, MENSAJE_TAMANO_EXCEDIDO_GENERAL } from '../../src/middleware/errores';
import type { ErrorHttp } from '../../src/tipos';

interface ErrorTamanoBodyParser extends ErrorHttp {
  type?: string;
  statusCode?: number;
  limit?: number;
  length?: number;
}

interface PeticionSimulada {
  readonly req: Request;
  readonly res: Response;
  readonly statusMock: ReturnType<typeof vi.fn<(codigo: number) => Response>>;
  readonly jsonMock: ReturnType<typeof vi.fn<(cuerpo: unknown) => Response>>;
  readonly next: NextFunction;
  readonly nextMock: ReturnType<typeof vi.fn<(err?: unknown) => void>>;
}

function crearPeticionSimulada(opciones: {
  readonly method?: string;
  readonly path?: string;
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  readonly body?: unknown;
} = {}): PeticionSimulada {
  const ruta = opciones.path ?? '/graphql';
  const req: Request = Object.create(express.request);
  Object.defineProperty(req, 'method', {
    value: opciones.method ?? 'POST',
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(req, 'url', {
    value: ruta,
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(req, 'path', {
    value: ruta,
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(req, 'headers', {
    value: { ...(opciones.headers ?? {}) },
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(req, 'body', {
    value: opciones.body,
    configurable: true,
    enumerable: true,
  });

  const res: Response = Object.create(express.response);
  const jsonMock = vi.fn<(cuerpo: unknown) => Response>(() => res);
  const statusMock = vi.fn<(codigo: number) => Response>(() => res);
  Object.defineProperty(res, 'status', {
    value: statusMock,
    configurable: true,
    enumerable: true,
  });
  Object.defineProperty(res, 'json', {
    value: jsonMock,
    configurable: true,
    enumerable: true,
  });

  const nextMock = vi.fn<(err?: unknown) => void>();
  const next: NextFunction = (...args: unknown[]) => {
    if (args.length > 0) {
      nextMock(args[0]);
      return;
    }
    nextMock();
  };

  return { req, res, statusMock, jsonMock, next, nextMock };
}

function crearErrorTamano(propiedades: {
  readonly message: string;
  readonly type?: string;
  readonly status?: number;
  readonly statusCode?: number;
  readonly limit?: number;
  readonly length?: number;
}): ErrorTamanoBodyParser {
  const err: ErrorTamanoBodyParser = new Error(propiedades.message);
  err.name = 'PayloadTooLargeError';
  if (propiedades.type !== undefined) err.type = propiedades.type;
  if (propiedades.status !== undefined) err.status = propiedades.status;
  if (propiedades.statusCode !== undefined) err.statusCode = propiedades.statusCode;
  if (propiedades.limit !== undefined) err.limit = propiedades.limit;
  if (propiedades.length !== undefined) err.length = propiedades.length;
  err.stack = 'PayloadTooLargeError: request entity too large\n    at readStream (body-parser.js:1:1)';
  return err;
}

describe('020 — Nivel Unitario: Falla #32 (límite de tamaño en GraphQL), manejadorErrores 413 y validarCsrf', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('CA-1: manejarErrorTamanoGraphQL responde HTTP 413 en formato GraphQL con BAD_REQUEST ante entity.too.large sin reflejar entrada', () => {
    expect(LIMITE_BODY_GRAPHQL).toBe('100kb');
    expect(MAX_BYTES_BODY_GRAPHQL).toBe(100 * 1024);
    expect(MENSAJE_TAMANO_EXCEDIDO_GRAPHQL).toBe(
      'La solicitud supera el tamaño máximo permitido de 100 KB.'
    );

    const erroresTamano: readonly ErrorTamanoBodyParser[] = [
      crearErrorTamano({
        message: 'request entity too large <script>alert(1)</script>',
        type: 'entity.too.large',
        status: 413,
        statusCode: 413,
        limit: 102400,
        length: 102401,
      }),
      crearErrorTamano({
        message: 'request entity too large',
        status: 413,
      }),
      crearErrorTamano({
        message: 'Payload too large',
        statusCode: 413,
      }),
    ];

    for (const err of erroresTamano) {
      const peticion = crearPeticionSimulada({
        method: 'POST',
        path: '/graphql',
        headers: { 'content-type': 'application/json' },
      });

      manejarErrorTamanoGraphQL(err, peticion.req, peticion.res, peticion.next);

      expect(peticion.nextMock).not.toHaveBeenCalled();
      expect(peticion.statusMock).toHaveBeenCalledWith(413);
      expect(peticion.jsonMock).toHaveBeenCalledWith({
        data: null,
        errors: [
          {
            message: MENSAJE_TAMANO_EXCEDIDO_GRAPHQL,
            extensions: { code: 'BAD_REQUEST' },
          },
        ],
      });

      const cuerpoTexto = JSON.stringify(peticion.jsonMock.mock.calls[0]?.[0]);
      expect(cuerpoTexto).not.toContain('request entity too large');
      expect(cuerpoTexto).not.toContain('PayloadTooLargeError');
      expect(cuerpoTexto).not.toContain('<script>');
      expect(cuerpoTexto).not.toContain('stacktrace');
      expect(cuerpoTexto).not.toContain('body-parser');
    }
  });

  it('CA-1: manejarErrorTamanoGraphQL delega a next cualquier error distinto de limite de tamano', () => {
    const errorSintaxisJson: ErrorTamanoBodyParser = new SyntaxError('Unexpected token } in JSON');
    errorSintaxisJson.status = 400;
    errorSintaxisJson.type = 'entity.parse.failed';

    const erroresNoTamano: readonly unknown[] = [
      errorSintaxisJson,
      new Error('Fallo inesperado de infraestructura'),
      { status: 500, message: 'Error genérico' },
    ];

    for (const err of erroresNoTamano) {
      const peticion = crearPeticionSimulada({
        method: 'POST',
        path: '/graphql',
        headers: { 'content-type': 'application/json' },
      });

      manejarErrorTamanoGraphQL(err, peticion.req, peticion.res, peticion.next);

      expect(peticion.nextMock).toHaveBeenCalledTimes(1);
      expect(peticion.nextMock).toHaveBeenCalledWith(err);
      expect(peticion.statusMock).not.toHaveBeenCalled();
      expect(peticion.jsonMock).not.toHaveBeenCalled();
    }
  });

  it('CA-6: manejadorErrores traduce entity.too.large al castellano con HTTP 413 sin exponer mensajes en ingles ni stacktrace', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(MENSAJE_TAMANO_EXCEDIDO_GENERAL).toBe(
      'La solicitud supera el tamaño máximo permitido.'
    );

    const erroresTamano: readonly ErrorTamanoBodyParser[] = [
      crearErrorTamano({
        message: 'request entity too large',
        type: 'entity.too.large',
        status: 413,
        statusCode: 413,
      }),
      crearErrorTamano({
        message: 'Payload too large',
        status: 413,
      }),
    ];

    for (const err of erroresTamano) {
      const peticion = crearPeticionSimulada({
        method: 'POST',
        path: '/api/admin/imagenes',
      });

      manejadorErrores(err, peticion.req, peticion.res, peticion.next);

      expect(peticion.statusMock).toHaveBeenCalledWith(413);
      expect(peticion.jsonMock).toHaveBeenCalledWith({
        error: MENSAJE_TAMANO_EXCEDIDO_GENERAL,
      });

      const cuerpoTexto = JSON.stringify(peticion.jsonMock.mock.calls[0]?.[0]);
      expect(cuerpoTexto).not.toContain('request entity too large');
      expect(cuerpoTexto).not.toContain('Payload too large');
      expect(cuerpoTexto).not.toContain('PayloadTooLargeError');
      expect(cuerpoTexto).not.toContain('stacktrace');
      expect(cuerpoTexto).not.toContain('body-parser');
    }

    const errorInterno: ErrorHttp = new Error('Detalle interno SQL secreto');
    errorInterno.stack = 'Error: Detalle interno SQL secreto\n    at db.ts:10:1';
    const peticion500 = crearPeticionSimulada({
      method: 'POST',
      path: '/api/admin/imagenes',
    });

    manejadorErrores(errorInterno, peticion500.req, peticion500.res, peticion500.next);

    expect(peticion500.statusMock).toHaveBeenCalledWith(500);
    expect(peticion500.jsonMock).toHaveBeenCalledWith({
      error: 'Error interno del servidor',
    });
    const texto500 = JSON.stringify(peticion500.jsonMock.mock.calls[0]?.[0]);
    expect(texto500).not.toContain('Detalle interno');
    expect(texto500).not.toContain('stacktrace');
  });

  it('CA-5: validarCsrf exige token CSRF incluso sobre rutas antes exentas como /api/auth/login', () => {
    const peticionLoginSinToken = crearPeticionSimulada({
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      body: { username: 'admin', password: 'x' },
    });

    validarCsrf(peticionLoginSinToken.req, peticionLoginSinToken.res, peticionLoginSinToken.next);

    expect(peticionLoginSinToken.nextMock).not.toHaveBeenCalled();
    expect(peticionLoginSinToken.statusMock).toHaveBeenCalledWith(403);
    expect(peticionLoginSinToken.jsonMock).toHaveBeenCalledWith({
      error: 'Token CSRF inválido',
    });

    for (const metodoSeguro of ['GET', 'HEAD', 'OPTIONS'] as const) {
      const peticionSegura = crearPeticionSimulada({
        method: metodoSeguro,
        path: '/api/admin/imagenes',
        headers: {},
      });

      validarCsrf(peticionSegura.req, peticionSegura.res, peticionSegura.next);

      expect(peticionSegura.nextMock).toHaveBeenCalledTimes(1);
      expect(peticionSegura.statusMock).not.toHaveBeenCalled();
    }
  });
});
