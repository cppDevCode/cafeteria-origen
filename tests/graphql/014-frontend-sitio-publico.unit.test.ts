import fs from 'fs';
import path from 'path';
import { parse } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  construirInputPedido,
  construirVariablesFiltro,
  QUERY_LISTAR_PRODUCTOS_MENU,
} from '../../src/public/js/app.js';
import {
  consultar,
  ErrorGraphQL,
  subirImagenAdmin,
} from '../../src/public/js/graphql.js';

const RUTA_GRAPHQL_JS = path.join(__dirname, '../../src/public/js/graphql.js');
const RUTA_APP_JS = path.join(__dirname, '../../src/public/js/app.js');

function enmascararComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(?<![:'"\w/])\/\/[^\n]*/g, '');
}

function respuestaJson(status: number, cuerpo: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => cuerpo,
  } as Response;
}

describe('014 — Nivel Unitario: cliente graphql.js, operaciones nombradas y auditoría estática', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('CA-1: consultar envia POST /graphql con Content-Type application/json y devuelve data', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      respuestaJson(200, {
        data: { productos: [{ id: '1', nombre: 'Espresso Pocillo Brasil', precio: 5020 }] },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const data = await consultar<{ productos: Array<{ id: string; nombre: string }> }>(
      'query Demo { productos { id nombre } }',
      { filtro: { origen: 'Brasil' } }
    );

    expect(data.productos).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/graphql');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init?.body))).toEqual({
      query: 'query Demo { productos { id nombre } }',
      variables: { filtro: { origen: 'Brasil' } },
    });
  });

  it('CA-1: consultar lanza ErrorGraphQL con errors[0].message y code aun cuando HTTP es 200', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      respuestaJson(200, {
        data: null,
        errors: [
          {
            message: 'La cantidad de cada ítem debe ser un entero entre 1 y 20.',
            extensions: { code: 'BAD_USER_INPUT' },
          },
        ],
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    let capturado: unknown = null;
    try {
      await consultar('mutation CrearPedido { crearPedido { id } }', {});
    } catch (err: unknown) {
      capturado = err;
    }

    expect(capturado).toBeInstanceOf(ErrorGraphQL);
    if (capturado instanceof ErrorGraphQL) {
      expect(capturado.message).toBe(
        'La cantidad de cada ítem debe ser un entero entre 1 y 20.'
      );
      expect(capturado.code).toBe('BAD_USER_INPUT');
      expect(capturado.status).toBe(200);
    }
  });

  it('CA-1: consultar lanza ErrorGraphQL ante error HTTP 500 o fallo de red', async () => {
    const fetchHttp500 = vi
      .fn<typeof fetch>()
      .mockResolvedValue(respuestaJson(500, { error: 'Fallo interno' }));
    vi.stubGlobal('fetch', fetchHttp500);

    await expect(consultar('query Yo { yo { id } }')).rejects.toThrow(ErrorGraphQL);

    const fetchRed = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchRed);

    await expect(consultar('query Yo { yo { id } }')).rejects.toThrow(Error);
  });

  it('CA-1: subirImagenAdmin solicita CSRF si existe y envia POST /api/admin/imagenes', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(respuestaJson(200, { csrfToken: 'tok_test_014' }))
      .mockResolvedValueOnce(
        respuestaJson(200, { mensaje: 'Archivo subido.', url: '/uploads/cafe.png', bytes: 128 })
      );
    vi.stubGlobal('fetch', fetchMock);

    const res = await subirImagenAdmin({
      nombre: 'cafe.png',
      contenidoBase64: 'iVBORw0KGgo=',
    });

    expect(res).toEqual({ mensaje: 'Archivo subido.', url: '/uploads/cafe.png', bytes: 128 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/csrf-token');
    const [urlPost, initPost] = fetchMock.mock.calls[1];
    expect(urlPost).toBe('/api/admin/imagenes');
    expect(initPost?.method).toBe('POST');
    expect(initPost?.credentials).toBe('same-origin');
    expect(initPost?.headers).toEqual({
      'Content-Type': 'application/json',
      'X-CSRF-Token': 'tok_test_014',
    });
    expect(JSON.parse(String(initPost?.body))).toEqual({
      nombre: 'cafe.png',
      contenidoBase64: 'iVBORw0KGgo=',
    });
  });

  it('CA-2: ListarProductosMenu es una operacion nombrada que usa variables sin interpolacion y no pide gramosCafe', () => {
    const ast = parse(QUERY_LISTAR_PRODUCTOS_MENU);
    expect(ast.definitions).toHaveLength(1);
    expect(QUERY_LISTAR_PRODUCTOS_MENU).toContain('query ListarProductosMenu');
    expect(QUERY_LISTAR_PRODUCTOS_MENU).toContain('$filtro: FiltroProductos');
    expect(QUERY_LISTAR_PRODUCTOS_MENU).not.toContain('gramosCafe');

    const vars = construirVariablesFiltro({
      tipo: 'EXPRESO',
      origen: 'Colombia',
      texto: "' OR 1=1 --",
    });
    expect(vars).toEqual({
      filtro: { tipo: 'EXPRESO', origen: 'Colombia', texto: "' OR 1=1 --" },
    });

    expect(construirVariablesFiltro({ tipo: '', origen: '', texto: '   ' })).toEqual({
      filtro: {},
    });

    expect(
      construirInputPedido('4', [{ id: '5', cantidad: 2 }])
    ).toEqual({
      mesaId: 4,
      items: [{ productoId: '5', cantidad: 2 }],
    });
    expect(construirInputPedido('', [{ id: 19, cantidad: 1 }])).toEqual({
      mesaId: null,
      items: [{ productoId: '19', cantidad: 1 }],
    });
  });

  it('CA-6: graphql.js es el unico archivo con fetch y ni graphql.js ni app.js usan innerHTML, outerHTML ni document.write', () => {
    const codigoGraphql = enmascararComentarios(fs.readFileSync(RUTA_GRAPHQL_JS, 'utf8'));
    const codigoApp = enmascararComentarios(fs.readFileSync(RUTA_APP_JS, 'utf8'));

    expect(codigoGraphql).toMatch(/\bfetch\s*\(/);
    expect(codigoApp).not.toMatch(/\bfetch\s*\(/);
    expect(codigoApp).not.toContain('/api/');

    for (const codigo of [codigoGraphql, codigoApp]) {
      expect(codigo).not.toMatch(/\binnerHTML\b/);
      expect(codigo).not.toMatch(/\bouterHTML\b/);
      expect(codigo).not.toMatch(/\bdocument\.write\b/);
    }
  });
});
