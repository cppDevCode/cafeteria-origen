import express, { type NextFunction, type Request, type Response } from 'express';
import type { GraphQLFormattedError } from 'graphql';
import { describe, expect, it, vi } from 'vitest';

import {
  CABECERAS_PREFLIGHT_CSRF,
  esContentTypeSimpleSinPreflight,
  extraerEsenciaMime,
  formatearErrorGraphQL,
  MENSAJE_BATCHING_DESHABILITADO,
  MENSAJE_CONTENIDO_JSON_REQUERIDO,
  MENSAJE_CSRF_BLOQUEADO,
  protegerCsrfGraphQL,
  rechazarBatchingHttp,
  tieneCabeceraPreflightCsrf,
} from '../../src/graphql/seguridad';

interface PeticionSimulada {
  readonly req: Request;
  readonly res: Response;
  readonly statusMock: ReturnType<typeof vi.fn<(codigo: number) => Response>>;
  readonly jsonMock: ReturnType<typeof vi.fn<(cuerpo: unknown) => Response>>;
  readonly next: NextFunction;
  readonly nextMock: ReturnType<typeof vi.fn<() => void>>;
}

function crearPeticionSimulada(opciones: {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  readonly body?: unknown;
}): PeticionSimulada {
  const req: Request = Object.create(express.request);
  Object.defineProperty(req, 'method', {
    value: opciones.method ?? 'POST',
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

  const nextMock = vi.fn<() => void>();
  const next: NextFunction = () => {
    nextMock();
  };
  return { req, res, statusMock, jsonMock, next, nextMock };
}

describe('006 — Nivel Unitario: Falla #29 (Batching HTTP) y Falla #8 TP4 (CSRF en GraphQL)', () => {
  it('CA-1: rechazarBatchingHttp bloquea cuerpos Array con HTTP 400 BAD_USER_INPUT y deja pasar objetos JSON', () => {
    const loteVacio = crearPeticionSimulada({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: [],
    });
    rechazarBatchingHttp(loteVacio.req, loteVacio.res, loteVacio.next);
    expect(loteVacio.nextMock).not.toHaveBeenCalled();
    expect(loteVacio.statusMock).toHaveBeenCalledWith(400);
    expect(loteVacio.jsonMock).toHaveBeenCalledWith({
      data: null,
      errors: [
        {
          message: MENSAJE_BATCHING_DESHABILITADO,
          extensions: { code: 'BAD_USER_INPUT' },
        },
      ],
    });

    const loteMultiple = crearPeticionSimulada({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: [{ query: 'query Uno { yo { id } }' }, { query: 'query Dos { yo { id } }' }],
    });
    rechazarBatchingHttp(loteMultiple.req, loteMultiple.res, loteMultiple.next);
    expect(loteMultiple.nextMock).not.toHaveBeenCalled();
    expect(loteMultiple.statusMock).toHaveBeenCalledWith(400);
    expect(loteMultiple.jsonMock).toHaveBeenCalledWith({
      data: null,
      errors: [
        {
          message: MENSAJE_BATCHING_DESHABILITADO,
          extensions: { code: 'BAD_USER_INPUT' },
        },
      ],
    });

    const operacionUnica = crearPeticionSimulada({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { query: 'query Unica { yo { id } }' },
    });
    rechazarBatchingHttp(operacionUnica.req, operacionUnica.res, operacionUnica.next);
    expect(operacionUnica.nextMock).toHaveBeenCalledTimes(1);
    expect(operacionUnica.statusMock).not.toHaveBeenCalled();

    const peticionGet = crearPeticionSimulada({
      method: 'GET',
      body: undefined,
    });
    rechazarBatchingHttp(peticionGet.req, peticionGet.res, peticionGet.next);
    expect(peticionGet.nextMock).toHaveBeenCalledTimes(1);
    expect(peticionGet.statusMock).not.toHaveBeenCalled();
  });

  it('CA-2: protegerCsrfGraphQL bloquea POST con Content-Type simple o ausente sin cabecera de preflight con HTTP 400 BAD_REQUEST', () => {
    expect(CABECERAS_PREFLIGHT_CSRF).toContain('apollo-require-preflight');
    expect(CABECERAS_PREFLIGHT_CSRF).toContain('x-apollo-operation-name');

    expect(extraerEsenciaMime('Application/JSON; charset=UTF-8')).toBe('application/json');
    expect(extraerEsenciaMime('text/plain; charset=utf-8')).toBe('text/plain');
    expect(extraerEsenciaMime(undefined)).toBeNull();
    expect(extraerEsenciaMime('   ')).toBeNull();

    expect(esContentTypeSimpleSinPreflight(undefined)).toBe(true);
    expect(esContentTypeSimpleSinPreflight('text/plain')).toBe(true);
    expect(esContentTypeSimpleSinPreflight('text/plain; charset=utf-8')).toBe(true);
    expect(esContentTypeSimpleSinPreflight('application/x-www-form-urlencoded')).toBe(true);
    expect(esContentTypeSimpleSinPreflight('multipart/form-data; boundary=---123')).toBe(true);
    expect(esContentTypeSimpleSinPreflight('application/json')).toBe(false);
    expect(esContentTypeSimpleSinPreflight('application/json; charset=utf-8')).toBe(false);

    expect(tieneCabeceraPreflightCsrf({ 'apollo-require-preflight': 'true' })).toBe(true);
    expect(tieneCabeceraPreflightCsrf({ 'x-apollo-operation-name': 'CrearResena' })).toBe(true);
    expect(tieneCabeceraPreflightCsrf({ 'apollo-require-preflight': ['true'] })).toBe(true);
    expect(tieneCabeceraPreflightCsrf({ 'apollo-require-preflight': '   ' })).toBe(false);
    expect(tieneCabeceraPreflightCsrf({})).toBe(false);

    const tiposSimples: readonly (string | undefined)[] = [
      undefined,
      'text/plain',
      'text/plain; charset=utf-8',
      'application/x-www-form-urlencoded',
      'multipart/form-data; boundary=abc123',
    ];

    for (const contentType of tiposSimples) {
      const headers = contentType ? { 'content-type': contentType } : {};
      const intento = crearPeticionSimulada({ method: 'POST', headers });
      protegerCsrfGraphQL(intento.req, intento.res, intento.next);

      expect(intento.nextMock).not.toHaveBeenCalled();
      expect(intento.statusMock).toHaveBeenCalledWith(400);
      expect(intento.jsonMock).toHaveBeenCalledWith({
        data: null,
        errors: [
          {
            message: MENSAJE_CSRF_BLOQUEADO,
            extensions: { code: 'BAD_REQUEST' },
          },
        ],
      });
    }
  });

  it('CA-5: protegerCsrfGraphQL exige application/json en POST incluso con cabecera de preflight y permite GET', () => {
    const postTextoConPreflight = crearPeticionSimulada({
      method: 'POST',
      headers: {
        'content-type': 'text/plain',
        'apollo-require-preflight': 'true',
      },
    });
    protegerCsrfGraphQL(
      postTextoConPreflight.req,
      postTextoConPreflight.res,
      postTextoConPreflight.next
    );
    expect(postTextoConPreflight.nextMock).not.toHaveBeenCalled();
    expect(postTextoConPreflight.statusMock).toHaveBeenCalledWith(400);
    expect(postTextoConPreflight.jsonMock).toHaveBeenCalledWith({
      data: null,
      errors: [
        {
          message: MENSAJE_CONTENIDO_JSON_REQUERIDO,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });

    const postXml = crearPeticionSimulada({
      method: 'POST',
      headers: { 'content-type': 'application/xml' },
    });
    protegerCsrfGraphQL(postXml.req, postXml.res, postXml.next);
    expect(postXml.nextMock).not.toHaveBeenCalled();
    expect(postXml.statusMock).toHaveBeenCalledWith(400);
    expect(postXml.jsonMock).toHaveBeenCalledWith({
      data: null,
      errors: [
        {
          message: MENSAJE_CONTENIDO_JSON_REQUERIDO,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });

    for (const mimeJson of ['application/json', 'application/json; charset=utf-8']) {
      const postValido = crearPeticionSimulada({
        method: 'POST',
        headers: { 'content-type': mimeJson },
      });
      protegerCsrfGraphQL(postValido.req, postValido.res, postValido.next);
      expect(postValido.nextMock).toHaveBeenCalledTimes(1);
      expect(postValido.statusMock).not.toHaveBeenCalled();
    }

    const getSinHeaders = crearPeticionSimulada({ method: 'GET', headers: {} });
    protegerCsrfGraphQL(getSinHeaders.req, getSinHeaders.res, getSinHeaders.next);
    expect(getSinHeaders.nextMock).toHaveBeenCalledTimes(1);
    expect(getSinHeaders.statusMock).not.toHaveBeenCalled();
  });

  it('CA-3: formatearErrorGraphQL traduce errores nativos de batching y CSRF al castellano sin stacktrace', () => {
    const erroresBatching: readonly string[] = [
      'Operation batching disabled.',
      'No operations found in request.',
    ];

    for (const mensajeOriginal of erroresBatching) {
      const formateadoApollo: GraphQLFormattedError = {
        message: mensajeOriginal,
        extensions: {
          code: 'BAD_REQUEST',
          stacktrace: ['BadRequestError: Operation batching disabled.'],
        },
      };

      const salida = formatearErrorGraphQL(formateadoApollo, new Error(mensajeOriginal));
      expect(salida.message).toBe(MENSAJE_BATCHING_DESHABILITADO);
      expect(salida.extensions).toEqual({ code: 'BAD_USER_INPUT' });
      const texto = JSON.stringify(salida);
      expect(texto).not.toContain('Operation batching');
      expect(texto).not.toContain('stacktrace');
    }

    const mensajeCsrfApollo =
      'This operation has been blocked as a potential Cross-Site Request Forgery (CSRF). Please either specify a \'content-type\' header...';
    const errorCsrfApollo: GraphQLFormattedError = {
      message: mensajeCsrfApollo,
      extensions: {
        code: 'BAD_REQUEST',
        stacktrace: ['BadRequestError: This operation has been blocked as a potential Cross-Site Request Forgery (CSRF)...'],
      },
    };

    const salidaCsrf = formatearErrorGraphQL(errorCsrfApollo, new Error(mensajeCsrfApollo));
    expect(salidaCsrf.message).toBe(MENSAJE_CSRF_BLOQUEADO);
    expect(salidaCsrf.extensions).toEqual({ code: 'BAD_REQUEST' });
    const textoCsrf = JSON.stringify(salidaCsrf);
    expect(textoCsrf).not.toContain('Cross-Site Request Forgery');
    expect(textoCsrf).not.toContain('stacktrace');
  });
});
