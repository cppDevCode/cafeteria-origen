import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import { MUTATION_CREAR_PEDIDO } from '../../src/public/js/app.js';
import {
  MUTATION_CAMBIAR_ESTADO_PEDIDO,
  MUTATION_LOGIN_BARRA,
  QUERY_COLA_DE_LA_BARRA,
  QUERY_SESION_ACTUAL,
} from '../../src/public/js/barra.js';
import { consultar, ErrorGraphQL } from '../../src/public/js/graphql.js';
import { sesiones } from '../../src/middleware/sesion';

function crearFetchSobreExpress(cookieHeader?: string) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const metodo = (init?.method ?? 'GET').toUpperCase();
    const cabeceras = (init?.headers ?? {}) as Record<string, string>;

    let peticion =
      metodo === 'POST' ? request(app).post(url) : request(app).get(url);

    if (cookieHeader) {
      peticion = peticion.set('Cookie', cookieHeader);
    }

    for (const [clave, valor] of Object.entries(cabeceras)) {
      peticion = peticion.set(clave, valor);
    }

    const res = init?.body ? await peticion.send(String(init.body)) : await peticion;

    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: async () => res.body,
    } as Response;
  });
}

async function iniciarSesionHttp(usuario: string, contrasena: string): Promise<string> {
  const res = await request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json')
    .send({
      query: MUTATION_LOGIN_BARRA,
      variables: { usuario, contrasena },
    });

  expect(res.status).toBe(200);
  expect(res.body.errors).toBeUndefined();
  const cookies = res.headers['set-cookie'];
  const arregloCookies = Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
  const sidCookie = arregloCookies.find((c) => c.startsWith('sid='));
  if (!sidCookie) {
    throw new Error('No se recibió cookie sid tras login.');
  }
  return sidCookie.split(';')[0] ?? '';
}

async function resetearYSembrarHttp(): Promise<void> {
  const resReset = await request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json')
    .send({ query: 'mutation { resetear }' });
  expect(resReset.status).toBe(200);
  expect(resReset.body.data).toEqual({ resetear: true });

  const resSembrar = await request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json')
    .send({ query: 'mutation { sembrar }' });
  expect(resSembrar.status).toBe(200);
  expect(resSembrar.body.data).toEqual({ sembrar: true });
}

describe('007 — Nivel Integración HTTP: activos estáticos barra.html/barra.js y flujo completo en POST /graphql', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
    sesiones.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('CA-4: Express sirve barra.html (module sin inline) y js/barra.js con HTTP 200', async () => {
    const resHtml = await request(app).get('/barra.html');
    expect(resHtml.status).toBe(200);
    expect(resHtml.text).toContain('Cola de la barra');
    expect(resHtml.text).toMatch(/<script\s+type="module"\s+src="\/js\/barra\.js"><\/script>/);
    expect(resHtml.text).not.toMatch(/\son(?:click|submit|change|input|load)=/i);
    expect(resHtml.text).not.toMatch(/\sstyle=/i);

    const resJs = await request(app).get('/js/barra.js');
    expect(resJs.status).toBe(200);
    expect(resJs.text).toContain('ColaDeLaBarra');
    expect(resJs.text).toContain('CambiarEstadoPedido');
  });

  it(
    'CA-1: POST /graphql con sesion BARISTA ejecuta ColaDeLaBarra devolviendo pedidos de mesa y Barra',
    async () => {
      process.env.NODE_ENV = 'test';
      await resetearYSembrarHttp();

      vi.stubGlobal('fetch', crearFetchSobreExpress());
      const catalogo = await consultar<{
        productos: Array<{ id: string; nombre: string }>;
      }>('query { productos { id nombre } }');
      const espresso = catalogo.productos.find(
        (p) => p.nombre === 'Espresso Mediano Colombia'
      );
      if (!espresso) throw new Error('Producto Espresso Mediano Colombia no encontrado.');

      const pedidoMesa = await consultar<{ crearPedido: { id: string } }>(
        MUTATION_CREAR_PEDIDO,
        {
          input: {
            mesaId: 4,
            items: [{ productoId: espresso.id, cantidad: 2 }],
          },
        }
      );

      const pedidoBarra = await consultar<{ crearPedido: { id: string } }>(
        MUTATION_CREAR_PEDIDO,
        {
          input: {
            mesaId: null,
            items: [{ productoId: espresso.id, cantidad: 1 }],
          },
        }
      );

      const cookieBarista = await iniciarSesionHttp('barista', 'cafe123');
      vi.stubGlobal('fetch', crearFetchSobreExpress(cookieBarista));

      await consultar(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
        id: pedidoBarra.crearPedido.id,
        estado: 'EN_PREPARACION',
      });

      const cola = await consultar<{
        pendientes: Array<{
          id: string;
          estado: string;
          mesa: { numero: number } | null;
          items: Array<{ cantidad: number; producto: { nombre: string } }>;
        }>;
        enPreparacion: Array<{
          id: string;
          estado: string;
          mesa: { numero: number } | null;
          items: Array<{ cantidad: number; producto: { nombre: string } }>;
        }>;
      }>(QUERY_COLA_DE_LA_BARRA);

      expect(cola.pendientes).toHaveLength(1);
      expect(cola.pendientes[0]).toMatchObject({
        id: pedidoMesa.crearPedido.id,
        estado: 'PENDIENTE',
        mesa: { numero: 4 },
        items: [{ cantidad: 2, producto: { nombre: 'Espresso Mediano Colombia' } }],
      });

      expect(cola.enPreparacion).toHaveLength(1);
      expect(cola.enPreparacion[0]).toMatchObject({
        id: pedidoBarra.crearPedido.id,
        estado: 'EN_PREPARACION',
        mesa: null,
        items: [{ cantidad: 1, producto: { nombre: 'Espresso Mediano Colombia' } }],
      });
    },
    30_000
  );

  it(
    'CA-2: flujo HTTP resetear -> sembrar -> crearPedido -> ColaDeLaBarra -> CambiarEstadoPedido hasta LISTO',
    async () => {
      process.env.NODE_ENV = 'test';
      await resetearYSembrarHttp();

      vi.stubGlobal('fetch', crearFetchSobreExpress());
      const catalogo = await consultar<{
        productos: Array<{ id: string; nombre: string }>;
      }>('query { productos { id nombre } }');
      const espresso = catalogo.productos.find(
        (p) => p.nombre === 'Espresso Mediano Colombia'
      );
      if (!espresso) throw new Error('Producto Espresso Mediano Colombia no encontrado.');

      const creado = await consultar<{
        crearPedido: { id: string; estado: string };
      }>(MUTATION_CREAR_PEDIDO, {
        input: {
          mesaId: 2,
          items: [{ productoId: espresso.id, cantidad: 2 }],
        },
      });
      expect(creado.crearPedido.estado).toBe('PENDIENTE');

      const cookieBarista = await iniciarSesionHttp('barista', 'cafe123');
      vi.stubGlobal('fetch', crearFetchSobreExpress(cookieBarista));

      const sesion = await consultar<{ yo: { rol: string } | null }>(QUERY_SESION_ACTUAL);
      expect(sesion.yo?.rol).toBe('BARISTA');

      const colaInicial = await consultar<{
        pendientes: Array<{ id: string }>;
        enPreparacion: Array<{ id: string }>;
      }>(QUERY_COLA_DE_LA_BARRA);
      expect(colaInicial.pendientes.map((p) => p.id)).toEqual([creado.crearPedido.id]);
      expect(colaInicial.enPreparacion).toHaveLength(0);

      const enPrep = await consultar<{
        cambiarEstadoPedido: { id: string; estado: string };
      }>(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
        id: creado.crearPedido.id,
        estado: 'EN_PREPARACION',
      });
      expect(enPrep.cambiarEstadoPedido.estado).toBe('EN_PREPARACION');

      const colaMedia = await consultar<{
        pendientes: Array<{ id: string }>;
        enPreparacion: Array<{ id: string }>;
      }>(QUERY_COLA_DE_LA_BARRA);
      expect(colaMedia.pendientes).toHaveLength(0);
      expect(colaMedia.enPreparacion.map((p) => p.id)).toEqual([creado.crearPedido.id]);

      const listo = await consultar<{
        cambiarEstadoPedido: { id: string; estado: string };
      }>(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
        id: creado.crearPedido.id,
        estado: 'LISTO',
      });
      expect(listo.cambiarEstadoPedido.estado).toBe('LISTO');

      const colaFinal = await consultar<{
        pendientes: Array<{ id: string }>;
        enPreparacion: Array<{ id: string }>;
      }>(QUERY_COLA_DE_LA_BARRA);
      expect(colaFinal.pendientes).toHaveLength(0);
      expect(colaFinal.enPreparacion).toHaveLength(0);

      const seguimiento = await consultar<{
        pedido: { id: string; estado: string } | null;
      }>('query ($id: ID!) { pedido(id: $id) { id estado } }', {
        id: creado.crearPedido.id,
      });
      expect(seguimiento.pedido).toEqual({
        id: creado.crearPedido.id,
        estado: 'LISTO',
      });
    },
    30_000
  );

  it(
    'CA-4: acceso de CLIENTE o anonimo en ColaDeLaBarra y CambiarEstadoPedido responde FORBIDDEN / UNAUTHENTICATED',
    async () => {
      process.env.NODE_ENV = 'test';
      await resetearYSembrarHttp();

      vi.stubGlobal('fetch', crearFetchSobreExpress());
      let errorAnonCola: unknown = null;
      try {
        await consultar(QUERY_COLA_DE_LA_BARRA);
      } catch (err: unknown) {
        errorAnonCola = err;
      }
      expect(errorAnonCola).toBeInstanceOf(ErrorGraphQL);
      expect((errorAnonCola as ErrorGraphQL).code).toBe('UNAUTHENTICATED');

      let errorAnonMutacion: unknown = null;
      try {
        await consultar(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
          id: '1',
          estado: 'EN_PREPARACION',
        });
      } catch (err: unknown) {
        errorAnonMutacion = err;
      }
      expect(errorAnonMutacion).toBeInstanceOf(ErrorGraphQL);
      expect((errorAnonMutacion as ErrorGraphQL).code).toBe('UNAUTHENTICATED');

      const claveCliente = process.env.CLIENTE_PASSWORD || 'Cliente_Origen2024!';
      const cookieCliente = await iniciarSesionHttp('cliente', claveCliente);
      vi.stubGlobal('fetch', crearFetchSobreExpress(cookieCliente));

      let errorClienteCola: unknown = null;
      try {
        await consultar(QUERY_COLA_DE_LA_BARRA);
      } catch (err: unknown) {
        errorClienteCola = err;
      }
      expect(errorClienteCola).toBeInstanceOf(ErrorGraphQL);
      expect((errorClienteCola as ErrorGraphQL).code).toBe('FORBIDDEN');

      let errorClienteMutacion: unknown = null;
      try {
        await consultar(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
          id: '1',
          estado: 'EN_PREPARACION',
        });
      } catch (err: unknown) {
        errorClienteMutacion = err;
      }
      expect(errorClienteMutacion).toBeInstanceOf(ErrorGraphQL);
      expect((errorClienteMutacion as ErrorGraphQL).code).toBe('FORBIDDEN');

      const cookieMozo = await iniciarSesionHttp('mozo', 'mozo123');
      vi.stubGlobal('fetch', crearFetchSobreExpress(cookieMozo));

      const colaMozo = await consultar<{ pendientes: unknown[]; enPreparacion: unknown[] }>(
        QUERY_COLA_DE_LA_BARRA
      );
      expect(colaMozo.pendientes).toEqual([]);
      expect(colaMozo.enPreparacion).toEqual([]);

      let errorMozoMutacion: unknown = null;
      try {
        await consultar(MUTATION_CAMBIAR_ESTADO_PEDIDO, {
          id: '1',
          estado: 'EN_PREPARACION',
        });
      } catch (err: unknown) {
        errorMozoMutacion = err;
      }
      expect(errorMozoMutacion).toBeInstanceOf(ErrorGraphQL);
      expect((errorMozoMutacion as ErrorGraphQL).code).toBe('FORBIDDEN');
    },
    30_000
  );
});
