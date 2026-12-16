import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { reiniciarRateLimitLogin } from '../../src/graphql/rate-limit';
import { MENSAJE_VARIABLES_INVALIDAS } from '../../src/graphql/seguridad';
import { inicializarBase, USUARIOS_INICIALES } from '../../src/inicializar';
import { sesiones } from '../../src/middleware/sesion';
import { listar as listarProductos } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, Pedido, ProductoConPrecio, Rol } from '../../src/tipos';

const MUTACION_LOGIN = `
  mutation LoginHttp015($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

const QUERY_PEDIDOS = `
  query ListarPedidosHttp($mesaId: Int, $estado: EstadoPedido) {
    pedidos(mesaId: $mesaId, estado: $estado) {
      id
      estado
      total
      creadoEn
      mesa {
        id
        numero
      }
      items {
        cantidad
        subtotal
        producto {
          id
          nombre
          precio
        }
      }
    }
  }
`;

const MUTACION_CAMBIAR_ESTADO = `
  mutation CambiarEstadoPedidoHttp($id: ID!, $estado: EstadoPedido!) {
    cambiarEstadoPedido(id: $id, estado: $estado) {
      id
      estado
      total
      creadoEn
      mesa {
        id
        numero
      }
      items {
        cantidad
        subtotal
        producto {
          id
          nombre
          precio
        }
      }
    }
  }
`;

const REGEX_ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

interface PedidoHttpRespuesta {
  readonly id: string;
  readonly estado: string;
  readonly total: number;
  readonly creadoEn: string;
  readonly mesa: { readonly id: string; readonly numero: number } | null;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esPedidoHttpRespuesta(valor: unknown): valor is PedidoHttpRespuesta {
  if (!esObjeto(valor)) return false;
  const mesaValida =
    valor.mesa === null ||
    (esObjeto(valor.mesa) &&
      typeof valor.mesa.id === 'string' &&
      typeof valor.mesa.numero === 'number');
  return (
    typeof valor.id === 'string' &&
    typeof valor.estado === 'string' &&
    typeof valor.total === 'number' &&
    typeof valor.creadoEn === 'string' &&
    mesaValida
  );
}

function extraerSidDeCabeceras(headers: Record<string, unknown>): string {
  const valor = headers['set-cookie'];
  const texto = Array.isArray(valor)
    ? valor.filter((item): item is string => typeof item === 'string').join('; ')
    : typeof valor === 'string'
      ? valor
      : '';
  const coincidencia = /sid=([0-9a-f]{64})/i.exec(texto);
  if (!coincidencia) {
    throw new Error('La respuesta de login no incluyó una cookie sid válida.');
  }
  return coincidencia[1];
}

function credencialesPorRol(rol: Rol): { usuario: string; contrasena: string } {
  const encontrado = USUARIOS_INICIALES.find((u) => u.rol === rol);
  if (!encontrado) {
    throw new Error(`No hay usuario inicial configurado para el rol: ${rol}`);
  }
  return { usuario: encontrado.username, contrasena: encontrado.password };
}

async function iniciarSesionPorRol(rol: Rol): Promise<string> {
  const { usuario, contrasena } = credencialesPorRol(rol);
  const res = await request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json')
    .send({
      query: MUTACION_LOGIN,
      variables: { usuario, contrasena },
    });

  if (res.status !== 200 || res.body.errors) {
    throw new Error(`Falló el login inicial para el rol ${rol}.`);
  }

  return extraerSidDeCabeceras(res.headers);
}

async function enviarPost(
  query: string,
  variables: Record<string, unknown> | undefined,
  sid?: string
) {
  const peticion = request(app)
    .post('/graphql')
    .set('Content-Type', 'application/json');

  if (sid) {
    peticion.set('Cookie', `sid=${sid}`);
  }

  return peticion.send(variables ? { query, variables } : { query });
}

async function buscarProducto(nombre: string): Promise<ProductoConPrecio> {
  const productos = await listarProductos({});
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

async function insertarPedidoDirectoConItem(
  pedidosCreados: number[],
  datos: {
    mesa: string | null;
    mesaId: number | null;
    estado: string;
    producto: ProductoConPrecio;
    cantidad: number;
    creadoEnIso: string;
  }
): Promise<Pedido> {
  const total = datos.producto.precio * datos.cantidad;
  const { rows } = await db.query<Pedido>(
    `INSERT INTO pedidos (mesa, mesa_id, cliente, estado, total, creado_en)
     VALUES ($1, $2, NULL, $3, $4, $5::timestamptz)
     RETURNING *`,
    [datos.mesa, datos.mesaId, datos.estado, total, datos.creadoEnIso]
  );
  const pedido = rows[0];
  pedidosCreados.push(pedido.id);

  await db.query(
    `INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario)
     VALUES ($1, $2, $3, $4)`,
    [pedido.id, datos.producto.id, datos.cantidad, datos.producto.precio]
  );

  return pedido;
}

async function leerEstadoEnDb(pedidoId: number): Promise<string | null> {
  const { rows } = await db.query<{ estado: string }>(
    'SELECT estado FROM pedidos WHERE id = $1',
    [pedidoId]
  );
  return rows[0]?.estado ?? null;
}

describe('015 — Nivel Integración HTTP: POST /graphql Query.pedidos y Mutation.cambiarEstadoPedido con cookie sid', () => {
  const pedidosCreados: number[] = [];
  const sidsPorRol: Partial<Record<Rol, string>> = {};

  function sidDe(rol: Rol): string {
    const sid = sidsPorRol[rol];
    if (!sid) {
      throw new Error(`No hay sesión inicializada para el rol ${rol}.`);
    }
    return sid;
  }

  beforeAll(async () => {
    reiniciarRateLimitLogin();
    await inicializarBase();

    for (const rol of ['admin', 'barista', 'mozo', 'cliente'] as const) {
      sidsPorRol[rol] = await iniciarSesionPorRol(rol);
    }
  }, 30_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  afterAll(() => {
    for (const rol of ['admin', 'barista', 'mozo', 'cliente'] as const) {
      const sid = sidsPorRol[rol];
      if (sid) {
        sesiones.delete(sid);
      }
    }
    reiniciarRateLimitLogin();
  });

  it('CA-1: POST /graphql Query.pedidos responde UNAUTHENTICATED sin cookie sid, FORBIDDEN para CLIENTE y HTTP 200 para BARISTA, MOZO y ADMIN', async () => {
    const resAnon = await enviarPost(QUERY_PEDIDOS, { mesaId: 0 });
    expect(resAnon.body.errors).toBeDefined();
    expect(resAnon.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
    expect(resAnon.body.errors[0].message).toBe(
      'Necesitás iniciar sesión para realizar esta operación.'
    );

    const resCliente = await enviarPost(QUERY_PEDIDOS, { mesaId: -1 }, sidDe('cliente'));
    expect(resCliente.body.errors).toBeDefined();
    expect(resCliente.body.errors[0].extensions.code).toBe('FORBIDDEN');
    expect(resCliente.body.errors[0].message).toBe(
      'No tenés permisos para realizar esta operación.'
    );

    for (const rol of ['barista', 'mozo', 'admin'] as const) {
      const resPermitido = await enviarPost(QUERY_PEDIDOS, {}, sidDe(rol));
      expect(resPermitido.status).toBe(200);
      expect(resPermitido.body.errors).toBeUndefined();
      expect(Array.isArray(resPermitido.body.data?.pedidos)).toBe(true);
    }
  });

  it('CA-2: POST /graphql Mutation.cambiarEstadoPedido responde UNAUTHENTICATED sin sesion, FORBIDDEN para CLIENTE y MOZO, y rechaza ejecucion por GET /graphql', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    const variables = { id: String(pedido.id), estado: 'EN_PREPARACION' };

    const resAnon = await enviarPost(MUTACION_CAMBIAR_ESTADO, variables);
    expect(resAnon.body.errors).toBeDefined();
    expect(resAnon.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
    expect(resAnon.body.errors[0].message).toBe(
      'Necesitás iniciar sesión para realizar esta operación.'
    );

    for (const rolDenegado of ['cliente', 'mozo'] as const) {
      const resDenegado = await enviarPost(
        MUTACION_CAMBIAR_ESTADO,
        variables,
        sidDe(rolDenegado)
      );
      expect(resDenegado.body.errors).toBeDefined();
      expect(resDenegado.body.errors[0].extensions.code).toBe('FORBIDDEN');
      expect(resDenegado.body.errors[0].message).toBe(
        'No tenés permisos para realizar esta operación.'
      );
    }

    const mutacionPorGet = `mutation CambiarPorGet { cambiarEstadoPedido(id: "${pedido.id}", estado: EN_PREPARACION) { id estado } }`;
    const resGet = await request(app)
      .get('/graphql')
      .set('Cookie', `sid=${sidDe('barista')}`)
      .query({ query: mutacionPorGet });

    expect(resGet.status).toBe(405);
    expect(resGet.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resGet.body.errors?.[0]?.message).toBe(
      'Las mutaciones solo se aceptan mediante POST /graphql.'
    );

    expect(await leerEstadoEnDb(pedido.id)).toBe('pendiente');
  });

  it('CA-4: POST /graphql Query.pedidos lista todos los pedidos en orden FIFO y filtra por mesaId y estado', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);
    const sidBarista = sidDe('barista');

    const pCancelado = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'cancelado',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-01T10:30:00.000Z',
    });
    const pPendMesa4 = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-01T10:00:00.000Z',
    });
    const pRestAbierto = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-01T10:05:00.000Z',
    });
    const pEnPrepMesa4 = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-01T10:10:00.000Z',
    });
    const pRestPreparando = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '5',
      mesaId: null,
      estado: 'preparando',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-01T10:10:00.000Z',
    });
    const pEntregadoMesa5 = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'entregado',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-01T10:20:00.000Z',
    });

    const idsPropios = new Set(pedidosCreados.map(String));
    const propiosDe = (cuerpo: unknown): PedidoHttpRespuesta[] => {
      if (!esObjeto(cuerpo) || !esObjeto(cuerpo.data) || !Array.isArray(cuerpo.data.pedidos)) {
        throw new Error('La respuesta HTTP no contiene data.pedidos.');
      }
      return cuerpo.data.pedidos
        .filter(esPedidoHttpRespuesta)
        .filter((p) => idsPropios.has(p.id));
    };

    const resTodos = await enviarPost(QUERY_PEDIDOS, {}, sidBarista);
    expect(resTodos.status).toBe(200);
    expect(resTodos.body.errors).toBeUndefined();
    const listaTodos = propiosDe(resTodos.body);
    expect(listaTodos.map((p) => p.id)).toEqual([
      String(pPendMesa4.id),
      String(pRestAbierto.id),
      String(pEnPrepMesa4.id),
      String(pRestPreparando.id),
      String(pEntregadoMesa5.id),
      String(pCancelado.id),
    ]);
    expect(listaTodos.map((p) => p.estado)).toEqual([
      'PENDIENTE',
      'PENDIENTE',
      'EN_PREPARACION',
      'EN_PREPARACION',
      'ENTREGADO',
      'CANCELADO',
    ]);

    const resMesa4 = await enviarPost(QUERY_PEDIDOS, { mesaId: mesa4.id }, sidBarista);
    expect(resMesa4.status).toBe(200);
    expect(resMesa4.body.errors).toBeUndefined();
    expect(propiosDe(resMesa4.body).map((p) => p.id)).toEqual([
      String(pPendMesa4.id),
      String(pEnPrepMesa4.id),
    ]);

    const resPendientes = await enviarPost(QUERY_PEDIDOS, { estado: 'PENDIENTE' }, sidBarista);
    expect(resPendientes.status).toBe(200);
    expect(resPendientes.body.errors).toBeUndefined();
    expect(propiosDe(resPendientes.body).map((p) => p.id)).toEqual([
      String(pPendMesa4.id),
      String(pRestAbierto.id),
    ]);

    const resCombinado = await enviarPost(
      QUERY_PEDIDOS,
      { mesaId: mesa4.id, estado: 'PENDIENTE' },
      sidBarista
    );
    expect(resCombinado.status).toBe(200);
    expect(resCombinado.body.errors).toBeUndefined();
    expect(propiosDe(resCombinado.body).map((p) => p.id)).toEqual([String(pPendMesa4.id)]);

    const resMesaInexistente = await enviarPost(QUERY_PEDIDOS, { mesaId: 999 }, sidBarista);
    expect(resMesaInexistente.status).toBe(200);
    expect(resMesaInexistente.body.errors).toBeUndefined();
    expect(resMesaInexistente.body.data.pedidos).toEqual([]);

    const resMesaInvalida = await enviarPost(QUERY_PEDIDOS, { mesaId: 0 }, sidBarista);
    expect(resMesaInvalida.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resMesaInvalida.body.errors?.[0]?.message).toBe(
      'El identificador de la mesa debe ser un entero positivo.'
    );
  });

  it('CA-2: POST /graphql Mutation.cambiarEstadoPedido actualiza el estado con sesion de BARISTA y ADMIN y persiste en minusculas canonicas', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const sidBarista = sidDe('barista');
    const sidAdmin = sidDe('admin');

    const pedido = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: muffin.id, cantidad: 2 }],
    });
    pedidosCreados.push(pedido.id);

    const resEnPrep = await enviarPost(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'EN_PREPARACION' },
      sidBarista
    );
    expect(resEnPrep.status).toBe(200);
    expect(resEnPrep.body.errors).toBeUndefined();
    expect(resEnPrep.body.data.cambiarEstadoPedido).toMatchObject({
      id: String(pedido.id),
      estado: 'EN_PREPARACION',
      total: 2 * muffin.precio,
      mesa: { id: String(mesa4.id), numero: 4 },
    });
    expect(resEnPrep.body.data.cambiarEstadoPedido.creadoEn).toMatch(REGEX_ISO_8601);
    expect(await leerEstadoEnDb(pedido.id)).toBe('en_preparacion');

    const resListo = await enviarPost(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'LISTO' },
      sidAdmin
    );
    expect(resListo.status).toBe(200);
    expect(resListo.body.errors).toBeUndefined();
    expect(resListo.body.data.cambiarEstadoPedido.estado).toBe('LISTO');
    expect(await leerEstadoEnDb(pedido.id)).toBe('listo');

    const resEntregado = await enviarPost(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'ENTREGADO' },
      sidBarista
    );
    expect(resEntregado.status).toBe(200);
    expect(resEntregado.body.errors).toBeUndefined();
    expect(resEntregado.body.data.cambiarEstadoPedido.estado).toBe('ENTREGADO');
    expect(await leerEstadoEnDb(pedido.id)).toBe('entregado');

    // Continuidad de pedido heredado REST en 'abierto' -> cancelado por ADMIN
    const pedidoRest = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-02T10:00:00.000Z',
    });

    const resRestCancelado = await enviarPost(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedidoRest.id), estado: 'CANCELADO' },
      sidAdmin
    );
    expect(resRestCancelado.status).toBe(200);
    expect(resRestCancelado.body.errors).toBeUndefined();
    expect(resRestCancelado.body.data.cambiarEstadoPedido.estado).toBe('CANCELADO');
    expect(resRestCancelado.body.data.cambiarEstadoPedido.mesa).toBeNull();
    expect(await leerEstadoEnDb(pedidoRest.id)).toBe('cancelado');
  });

  it('CA-3: POST /graphql Mutation.cambiarEstadoPedido devuelve BAD_USER_INPUT ante transicion ilegal o id invalido y NOT_FOUND ante id inexistente', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const sidBarista = sidDe('barista');

    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    for (const destinoIlegal of ['LISTO', 'ENTREGADO', 'PENDIENTE'] as const) {
      const resIlegal = await enviarPost(
        MUTACION_CAMBIAR_ESTADO,
        { id: String(pedido.id), estado: destinoIlegal },
        sidBarista
      );
      expect(resIlegal.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resIlegal.body.errors?.[0]?.message).toBe(
        'La transición de estado solicitada no está permitida.'
      );
    }
    expect(await leerEstadoEnDb(pedido.id)).toBe('pendiente');

    for (const idInvalido of ['abc', '0', '-1', '<script>alert(1)</script>']) {
      const resIdInvalido = await enviarPost(
        MUTACION_CAMBIAR_ESTADO,
        { id: idInvalido, estado: 'EN_PREPARACION' },
        sidBarista
      );
      expect(resIdInvalido.body.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resIdInvalido.body.errors?.[0]?.message).toBe(
        'El identificador del pedido no es válido.'
      );
      expect(resIdInvalido.body.errors?.[0]?.message).not.toContain(idInvalido);
    }

    const resInexistente = await enviarPost(
      MUTACION_CAMBIAR_ESTADO,
      { id: '999999', estado: 'EN_PREPARACION' },
      sidBarista
    );
    expect(resInexistente.body.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
    expect(resInexistente.body.errors?.[0]?.message).toBe('El pedido solicitado no existe.');
  });

  it('CA-6: POST /graphql Query.pedidos con payload SQLi en variable mesaId responde BAD_USER_INPUT con mensaje generico sin reflejar el payload', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa2 = await buscarMesaPorNumero(2);
    const mesa3 = await buscarMesaPorNumero(3);

    await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '2',
      mesaId: mesa2.id,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-03T10:00:00.000Z',
    });
    await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '3',
      mesaId: mesa3.id,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-03-03T10:05:00.000Z',
    });

    const payloadSqli = "' OR '1'='1";
    const espiaQuery = vi.spyOn(db, 'query');

    const res = await enviarPost(QUERY_PEDIDOS, { mesaId: payloadSqli }, sidDe('barista'));

    expect([200, 400]).toContain(res.status);
    expect(res.body.data).toBeUndefined();
    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(res.body.errors[0].message).toBe(MENSAJE_VARIABLES_INVALIDAS);

    const cuerpoTexto = JSON.stringify(res.body);
    expect(cuerpoTexto).not.toContain(payloadSqli);
    expect(cuerpoTexto).not.toContain("'1'='1");
    expect(cuerpoTexto).not.toContain('$mesaId');
    expect(cuerpoTexto).not.toContain('stacktrace');

    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
