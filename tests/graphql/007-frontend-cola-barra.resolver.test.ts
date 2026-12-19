import crypto from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import {
  MAX_INTENTOS_LOGIN_CUENTA,
  registrarFalloRateLimitLogin,
  verificarRateLimitLogin,
} from '../../src/graphql/rate-limit';
import {
  MENSAJE_SOLO_ENTORNO_TEST,
  testResolvers,
} from '../../src/graphql/resolvers/test.resolvers';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
import {
  avanzarEstadoConCliente,
  cargarColaConCliente,
  iniciarRefrescoAutomatico,
  INTERVALO_REFRESCO_MS,
  type EstadoBarraUI,
  type FuncionConsultarBarra,
} from '../../src/public/js/barra.js';
import { consultar, ErrorGraphQL } from '../../src/public/js/graphql.js';
import { listar as listarProductos } from '../../src/services/catalogo.service';
import {
  cambiarEstadoPedido,
  crearPedido,
} from '../../src/services/pedidos.service';
import type { UsuarioSesion } from '../../src/tipos';

const BARISTA_SESION: UsuarioSesion = {
  id: 3,
  username: 'barista',
  rol: 'barista',
  nombre: 'Barista',
};

function crearContexto(usuario: UsuarioSesion | null): ContextoGraphQL {
  return { usuario, loaders: crearLoaders() };
}

function crearFetchSobreApollo(usuario: UsuarioSesion | null) {
  const servidor = crearServidorApollo(undefined, { entorno: 'test' });
  return vi.fn<typeof fetch>(async (_input, init) => {
    const cuerpo = JSON.parse(String(init?.body ?? '{}')) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const respuesta = await servidor.executeOperation(
      { query: cuerpo.query, variables: cuerpo.variables },
      { contextValue: crearContexto(usuario) }
    );
    const single = respuesta.body.kind === 'single' ? respuesta.body.singleResult : {};
    return {
      ok: true,
      status: 200,
      json: async () => single,
    } as Response;
  });
}

function extraerCodigoGraphQL(error: unknown): unknown {
  if (
    typeof error === 'object' &&
    error !== null &&
    'extensions' in error &&
    typeof error.extensions === 'object' &&
    error.extensions !== null &&
    'code' in error.extensions
  ) {
    return error.extensions.code;
  }
  return undefined;
}

describe('007 — Nivel Resolvers/Controlador: mutaciones de test y flujos de barra.js', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
    sesiones.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it(
    'CA-3: mutaciones resetear y sembrar operan en NODE_ENV=test y limpian sesiones y rate-limit',
    async () => {
      process.env.NODE_ENV = 'test';
      const servidor = crearServidorApollo(undefined, { entorno: 'test' });

      const sid = crypto.randomBytes(32).toString('hex');
      sesiones.set(sid, {
        usuario: BARISTA_SESION,
        creadaEn: Date.now(),
        expiraEn: Date.now() + TTL_SESION_MS,
      });
      for (let i = 0; i < MAX_INTENTOS_LOGIN_CUENTA; i += 1) {
        registrarFalloRateLimitLogin('barista', '127.0.0.1');
      }
      expect(() => verificarRateLimitLogin('barista', '127.0.0.1')).toThrow();

      const resReset = await servidor.executeOperation(
        { query: 'mutation { resetear }' },
        { contextValue: crearContexto(null) }
      );
      expect(resReset.body.kind).toBe('single');
      if (resReset.body.kind === 'single') {
        expect(resReset.body.singleResult.errors).toBeUndefined();
        expect(resReset.body.singleResult.data).toEqual({ resetear: true });
      }
      expect(sesiones.size).toBe(0);
      expect(() => verificarRateLimitLogin('barista', '127.0.0.1')).not.toThrow();

      const resSembrar = await servidor.executeOperation(
        { query: 'mutation { sembrar }' },
        { contextValue: crearContexto(null) }
      );
      expect(resSembrar.body.kind).toBe('single');
      if (resSembrar.body.kind === 'single') {
        expect(resSembrar.body.singleResult.errors).toBeUndefined();
        expect(resSembrar.body.singleResult.data).toEqual({ sembrar: true });
      }

      const resProductos = await servidor.executeOperation(
        { query: 'query { productos { id } }' },
        { contextValue: crearContexto(null) }
      );
      expect(resProductos.body.kind).toBe('single');
      if (resProductos.body.kind === 'single') {
        const productos = resProductos.body.singleResult.data?.productos;
        expect(Array.isArray(productos)).toBe(true);
        expect(productos).toHaveLength(20);
      }
    },
    30_000
  );

  it('CA-3: testResolvers rechaza invocacion directa fuera de NODE_ENV=test con FORBIDDEN', async () => {
    for (const entorno of ['production', 'development'] as const) {
      process.env.NODE_ENV = entorno;

      let errorReset: unknown = null;
      try {
        await testResolvers.Mutation.resetear(undefined, {}, crearContexto(null));
      } catch (err: unknown) {
        errorReset = err;
      }
      expect(extraerCodigoGraphQL(errorReset)).toBe('FORBIDDEN');
      expect((errorReset as Error).message).toBe(MENSAJE_SOLO_ENTORNO_TEST);

      let errorSembrar: unknown = null;
      try {
        await testResolvers.Mutation.sembrar(undefined, {}, crearContexto(null));
      } catch (err: unknown) {
        errorSembrar = err;
      }
      expect(extraerCodigoGraphQL(errorSembrar)).toBe('FORBIDDEN');
      expect((errorSembrar as Error).message).toBe(MENSAJE_SOLO_ENTORNO_TEST);
    }
  });

  it(
    'CA-1: cargarColaConCliente consulta PENDIENTE y EN_PREPARACION en una sola llamada con consultar()',
    async () => {
      process.env.NODE_ENV = 'test';
      const servidor = crearServidorApollo(undefined, { entorno: 'test' });
      await servidor.executeOperation(
        { query: 'mutation { resetear }' },
        { contextValue: crearContexto(null) }
      );
      await servidor.executeOperation(
        { query: 'mutation { sembrar }' },
        { contextValue: crearContexto(null) }
      );

      const productos = await listarProductos({});
      const producto = productos[0];
      if (!producto) throw new Error('Catálogo vacío tras sembrar.');

      const pedidoMesa = await crearPedido({
        mesaId: 4,
        items: [{ productoId: producto.id, cantidad: 2 }],
      });
      const pedidoBarra = await crearPedido({
        mesaId: null,
        items: [{ productoId: producto.id, cantidad: 1 }],
      });
      await cambiarEstadoPedido(pedidoBarra.id, 'EN_PREPARACION');

      const fetchApollo = crearFetchSobreApollo(BARISTA_SESION);
      vi.stubGlobal('fetch', fetchApollo);
      const llamadasConsultar = vi.fn();
      const consultarSpy: FuncionConsultarBarra = (operacion, variables) => {
        llamadasConsultar(operacion, variables);
        return consultar(operacion, variables);
      };
      const estado: EstadoBarraUI = {
        pendientes: [],
        enPreparacion: [],
        listosRecientes: [],
      };
      const feedbackEl = { className: 'form-feedback is-error', textContent: 'Error previo' };
      const renderColaFn = vi.fn();

      const ok = await cargarColaConCliente({
        consultarFn: consultarSpy,
        estado,
        feedbackEl,
        renderColaFn,
      });

      expect(ok).toBe(true);
      expect(llamadasConsultar).toHaveBeenCalledTimes(1);
      expect(fetchApollo).toHaveBeenCalledTimes(1);
      expect(renderColaFn).toHaveBeenCalledTimes(1);
      expect(feedbackEl.textContent).toBe('');
      expect(estado.pendientes).toHaveLength(1);
      expect(estado.pendientes[0]?.id).toBe(String(pedidoMesa.id));
      expect(estado.pendientes[0]?.mesa).toEqual({ numero: 4 });
      expect(estado.enPreparacion).toHaveLength(1);
      expect(estado.enPreparacion[0]?.id).toBe(String(pedidoBarra.id));
      expect(estado.enPreparacion[0]?.mesa).toBeNull();
    },
    30_000
  );

  it(
    'CA-2: avanzarEstadoConCliente ejecuta CambiarEstadoPedido hasta LISTO, registra listos recientes y refresca la cola',
    async () => {
      process.env.NODE_ENV = 'test';
      const servidor = crearServidorApollo(undefined, { entorno: 'test' });
      await servidor.executeOperation(
        { query: 'mutation { resetear }' },
        { contextValue: crearContexto(null) }
      );
      await servidor.executeOperation(
        { query: 'mutation { sembrar }' },
        { contextValue: crearContexto(null) }
      );

      const productos = await listarProductos({});
      const producto = productos[0];
      if (!producto) throw new Error('Catálogo vacío tras sembrar.');

      const pedido = await crearPedido({
        mesaId: 3,
        items: [{ productoId: producto.id, cantidad: 1 }],
      });

      vi.stubGlobal('fetch', crearFetchSobreApollo(BARISTA_SESION));
      const estado: EstadoBarraUI = {
        pendientes: [],
        enPreparacion: [],
        listosRecientes: [],
      };
      const feedbackEl = { className: '', textContent: '' as string | null };
      const renderColaFn = vi.fn();
      const renderListosFn = vi.fn();

      await cargarColaConCliente({
        consultarFn: consultar,
        estado,
        feedbackEl,
        renderColaFn,
      });

      const paso1 = await avanzarEstadoConCliente({
        consultarFn: consultar,
        pedidoId: pedido.id,
        nuevoEstado: 'EN_PREPARACION',
        estado,
        feedbackEl,
        renderColaFn,
        renderListosFn,
      });

      expect(paso1).toBe(true);
      expect(feedbackEl.className).toContain('is-ok');
      expect(feedbackEl.textContent).toContain('EN_PREPARACION');
      expect(estado.pendientes).toHaveLength(0);
      expect(estado.enPreparacion).toHaveLength(1);
      expect(estado.enPreparacion[0]?.id).toBe(String(pedido.id));

      const paso2 = await avanzarEstadoConCliente({
        consultarFn: consultar,
        pedidoId: pedido.id,
        nuevoEstado: 'LISTO',
        estado,
        feedbackEl,
        renderColaFn,
        renderListosFn,
      });

      expect(paso2).toBe(true);
      expect(feedbackEl.className).toContain('is-ok');
      expect(feedbackEl.textContent).toContain('LISTO');
      expect(estado.enPreparacion).toHaveLength(0);
      expect(renderListosFn).toHaveBeenCalledTimes(1);
      expect(estado.listosRecientes).toHaveLength(1);
      expect(estado.listosRecientes[0]).toMatchObject({
        id: String(pedido.id),
        estado: 'LISTO',
        mesa: { numero: 3 },
      });
    },
    30_000
  );

  it('CA-2: ante error en CambiarEstadoPedido o ColaDeLaBarra muestra errors[0].message con textContent y conserva la cola', async () => {
    const pendientesIniciales = [
      {
        id: '10',
        estado: 'PENDIENTE',
        creadoEn: '2026-12-16T16:00:00.000Z',
        mesa: { numero: 2 },
        items: [{ cantidad: 1, producto: { nombre: 'Espresso Mediano Colombia' } }],
      },
    ];
    const estado: EstadoBarraUI = {
      pendientes: pendientesIniciales.map((p) => ({ ...p })),
      enPreparacion: [],
      listosRecientes: [],
    };
    const feedbackEl = { className: '', textContent: '' as string | null };
    const renderColaFn = vi.fn();

    const okMutacion = await avanzarEstadoConCliente({
      consultarFn: async () => {
        throw new ErrorGraphQL('La transición de estado solicitada no está permitida.', {
          code: 'BAD_USER_INPUT',
          status: 200,
        });
      },
      pedidoId: '10',
      nuevoEstado: 'LISTO',
      estado,
      feedbackEl,
      renderColaFn,
    });

    expect(okMutacion).toBe(false);
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe(
      'La transición de estado solicitada no está permitida.'
    );
    expect(estado.pendientes).toEqual(pendientesIniciales);
    expect(renderColaFn).not.toHaveBeenCalled();

    const okRed = await cargarColaConCliente({
      consultarFn: async () => {
        throw new TypeError('Failed to fetch');
      },
      estado,
      feedbackEl,
      renderColaFn,
    });

    expect(okRed).toBe(false);
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe('Error de conexión con el servidor.');
    expect(estado.pendientes).toEqual(pendientesIniciales);
  });

  it('CA-2: iniciarRefrescoAutomatico programa polling cada 10000 ms sin solapar ejecuciones y se detiene al cerrar sesion', async () => {
    vi.useFakeTimers();

    const pendientes: Array<() => void> = [];
    const refrescarFn = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          pendientes.push(resolve);
        })
    );

    const detener = iniciarRefrescoAutomatico({
      intervaloMs: INTERVALO_REFRESCO_MS,
      refrescarFn,
    });

    await vi.advanceTimersByTimeAsync(10_000);
    expect(refrescarFn).toHaveBeenCalledTimes(1);

    // Mientras la primera ejecución sigue en vuelo, otro tick de 10 s no la solapa.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(refrescarFn).toHaveBeenCalledTimes(1);

    pendientes.shift()?.();
    await Promise.resolve();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(refrescarFn).toHaveBeenCalledTimes(2);

    pendientes.shift()?.();
    await Promise.resolve();

    detener();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(refrescarFn).toHaveBeenCalledTimes(2);
  });
});
