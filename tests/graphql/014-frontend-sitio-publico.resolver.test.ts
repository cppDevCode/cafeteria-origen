import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import {
  enviarPedidoConCliente,
  enviarResenaConCliente,
  type ItemCarritoUI,
} from '../../src/public/js/app.js';
import { consultar, ErrorGraphQL } from '../../src/public/js/graphql.js';
import { listar } from '../../src/services/catalogo.service';
import type { Mesa, ProductoConPrecio } from '../../src/tipos';

function contextoAnonimo(): ContextoGraphQL {
  return { usuario: null, loaders: crearLoaders() };
}

function crearFetchSobreApollo() {
  const servidor = crearServidorApollo();
  return vi.fn<typeof fetch>(async (_input, init) => {
    const cuerpo = JSON.parse(String(init?.body ?? '{}')) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const respuesta = await servidor.executeOperation(
      { query: cuerpo.query, variables: cuerpo.variables },
      { contextValue: contextoAnonimo() }
    );
    const single = respuesta.body.kind === 'single' ? respuesta.body.singleResult : {};
    return {
      ok: true,
      status: 200,
      json: async () => single,
    } as Response;
  });
}

async function buscarProducto(nombre: string): Promise<ProductoConPrecio> {
  const productos = await listar({});
  const encontrado = productos.find((p) => p.nombre === nombre);
  if (!encontrado) {
    throw new Error(`Producto de prueba no encontrado: ${nombre}`);
  }
  return encontrado;
}

async function buscarMesaPorNumero(numero: number): Promise<Mesa> {
  const { rows } = await db.query<Mesa>(
    'SELECT id, numero FROM mesas WHERE numero = $1',
    [numero]
  );
  if (!rows[0]) {
    throw new Error(`Mesa de prueba no encontrada: ${numero}`);
  }
  return rows[0];
}

describe('014 — Nivel Resolvers/Controlador: flujos de app.js sobre cliente GraphQL', () => {
  const pedidosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  it('CA-3: ante error en CrearPedido (HTTP 200 con errors) muestra errors[0].message con textContent y conserva el carrito intacto', async () => {
    vi.stubGlobal('fetch', crearFetchSobreApollo());
    const muffin = await buscarProducto('Muffin de chocolate');
    const carritoInicial: ItemCarritoUI[] = [
      { id: String(muffin.id), nombre: muffin.nombre, precio: muffin.precio, cantidad: 21 },
    ];
    const estado = { carrito: carritoInicial.map((item) => ({ ...item })) };
    const feedbackEl = { className: '', textContent: '' as string | null };
    const guardarCarritoFn = vi.fn();
    const renderCarritoFn = vi.fn();
    const resetFormFn = vi.fn();

    const ok = await enviarPedidoConCliente({
      consultarFn: consultar,
      mesaValor: '4',
      estado,
      feedbackEl,
      guardarCarritoFn,
      renderCarritoFn,
      resetFormFn,
    });

    expect(ok).toBe(false);
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe(
      'La cantidad de cada ítem debe ser un entero entre 1 y 20.'
    );
    expect(estado.carrito).toEqual(carritoInicial);
    expect(guardarCarritoFn).not.toHaveBeenCalled();
    expect(renderCarritoFn).not.toHaveBeenCalled();
    expect(resetFormFn).not.toHaveBeenCalled();
  });

  it('CA-3: ante error de red en CrearPedido muestra mensaje de error con textContent y conserva el carrito', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const carritoInicial: ItemCarritoUI[] = [
      { id: String(muffin.id), nombre: muffin.nombre, precio: muffin.precio, cantidad: 2 },
    ];
    const estado = { carrito: carritoInicial.map((item) => ({ ...item })) };
    const feedbackEl = { className: '', textContent: '' as string | null };
    const guardarCarritoFn = vi.fn();
    const renderCarritoFn = vi.fn();
    const resetFormFn = vi.fn();

    const ok = await enviarPedidoConCliente({
      consultarFn: async () => {
        throw new TypeError('Failed to fetch');
      },
      mesaValor: '4',
      estado,
      feedbackEl,
      guardarCarritoFn,
      renderCarritoFn,
      resetFormFn,
    });

    expect(ok).toBe(false);
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe('Error de conexión con el servidor.');
    expect(estado.carrito).toEqual(carritoInicial);
    expect(guardarCarritoFn).not.toHaveBeenCalled();
    expect(resetFormFn).not.toHaveBeenCalled();
  });

  it('CA-4: ante CrearPedido exitoso con mesa y para retirar en barra muestra confirmacion PENDIENTE y vacia el carrito', async () => {
    vi.stubGlobal('fetch', crearFetchSobreApollo());
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    const estadoMesa = {
      carrito: [
        { id: String(espresso.id), nombre: espresso.nombre, precio: espresso.precio, cantidad: 2 },
        { id: String(muffin.id), nombre: muffin.nombre, precio: muffin.precio, cantidad: 1 },
      ],
    };
    const feedbackMesa = { className: '', textContent: '' as string | null };
    const guardarFn = vi.fn();
    const renderFn = vi.fn();
    const resetFn = vi.fn();
    const mostrarSegFn = vi.fn((pedidoId: string) => {
      pedidosCreados.push(Number(pedidoId));
    });

    const okMesa = await enviarPedidoConCliente({
      consultarFn: consultar,
      mesaValor: String(mesa4.id),
      estado: estadoMesa,
      feedbackEl: feedbackMesa,
      guardarCarritoFn: guardarFn,
      renderCarritoFn: renderFn,
      resetFormFn: resetFn,
      mostrarSeguimientoFn: mostrarSegFn,
    });

    expect(okMesa).toBe(true);
    expect(feedbackMesa.className).toContain('is-ok');
    expect(feedbackMesa.textContent).toContain('PENDIENTE');
    expect(feedbackMesa.textContent).toContain('Mesa 4');
    expect(estadoMesa.carrito).toEqual([]);
    expect(guardarFn).toHaveBeenCalledTimes(1);
    expect(renderFn).toHaveBeenCalledTimes(1);
    expect(resetFn).toHaveBeenCalledTimes(1);
    expect(mostrarSegFn).toHaveBeenCalledTimes(1);

    // Retiro en barra (mesaId: null)
    const estadoBarra = {
      carrito: [
        { id: String(muffin.id), nombre: muffin.nombre, precio: muffin.precio, cantidad: 1 },
      ],
    };
    const feedbackBarra = { className: '', textContent: '' as string | null };
    const okBarra = await enviarPedidoConCliente({
      consultarFn: consultar,
      mesaValor: '',
      estado: estadoBarra,
      feedbackEl: feedbackBarra,
      guardarCarritoFn: vi.fn(),
      renderCarritoFn: vi.fn(),
      resetFormFn: vi.fn(),
      mostrarSeguimientoFn: (pedidoId: string) => {
        pedidosCreados.push(Number(pedidoId));
      },
    });

    expect(okBarra).toBe(true);
    expect(feedbackBarra.textContent).toContain('PENDIENTE');
    expect(feedbackBarra.textContent).toContain('Barra');
    expect(estadoBarra.carrito).toEqual([]);
  });

  it('CA-5: ante error en CrearResena muestra errors[0].message con textContent sin resetear el formulario', async () => {
    vi.stubGlobal('fetch', crearFetchSobreApollo());
    const feedbackEl = { className: '', textContent: '' as string | null };
    const resetFormFn = vi.fn();
    const recargarResenasFn = vi.fn();

    const ok = await enviarResenaConCliente({
      consultarFn: consultar,
      texto: '<script>alert(1)</script> Excelente café',
      puntaje: 5,
      feedbackEl,
      resetFormFn,
      recargarResenasFn,
    });

    expect(ok).toBe(false);
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe(
      'Necesitás iniciar sesión para realizar esta operación.'
    );
    expect(resetFormFn).not.toHaveBeenCalled();
    expect(recargarResenasFn).not.toHaveBeenCalled();

    // Error controlado directo desde cliente
    const feedbackDirecto = { className: '', textContent: '' as string | null };
    await enviarResenaConCliente({
      consultarFn: async () => {
        throw new ErrorGraphQL('El puntaje debe ser un número entero entre 1 y 5.', {
          code: 'BAD_USER_INPUT',
          status: 200,
        });
      },
      texto: 'Bueno',
      puntaje: 6,
      feedbackEl: feedbackDirecto,
      resetFormFn,
      recargarResenasFn,
    });
    expect(feedbackDirecto.textContent).toBe(
      'El puntaje debe ser un número entero entre 1 y 5.'
    );
  });
});
