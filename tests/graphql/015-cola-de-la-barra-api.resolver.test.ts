import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import type { EstadoPedido } from '../../src/graphql/generated/types';
import { crearLoaders } from '../../src/graphql/loaders';
import { MENSAJE_VARIABLES_INVALIDAS } from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar as listarProductos } from '../../src/services/catalogo.service';
import { crearPedido } from '../../src/services/pedidos.service';
import type { Mesa, Pedido, ProductoConPrecio, Rol, UsuarioSesion } from '../../src/tipos';

const QUERY_PEDIDOS = `
  query ListarPedidos($mesaId: Int, $estado: EstadoPedido) {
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
  mutation CambiarEstadoPedido($id: ID!, $estado: EstadoPedido!) {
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

interface ProductoItemGraphQL {
  readonly id: string;
  readonly nombre: string;
  readonly precio: number;
}

interface ItemPedidoGraphQL {
  readonly cantidad: number;
  readonly subtotal: number;
  readonly producto: ProductoItemGraphQL;
}

interface MesaGraphQL {
  readonly id: string;
  readonly numero: number;
}

interface PedidoGraphQL {
  readonly id: string;
  readonly estado: string;
  readonly total: number;
  readonly creadoEn: string;
  readonly mesa: MesaGraphQL | null;
  readonly items: readonly ItemPedidoGraphQL[];
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esMesaGraphQL(valor: unknown): valor is MesaGraphQL {
  return esObjeto(valor) && typeof valor.id === 'string' && typeof valor.numero === 'number';
}

function esItemPedidoGraphQL(valor: unknown): valor is ItemPedidoGraphQL {
  return (
    esObjeto(valor) &&
    typeof valor.cantidad === 'number' &&
    typeof valor.subtotal === 'number' &&
    esObjeto(valor.producto) &&
    typeof valor.producto.id === 'string' &&
    typeof valor.producto.nombre === 'string' &&
    typeof valor.producto.precio === 'number'
  );
}

function esPedidoGraphQL(valor: unknown): valor is PedidoGraphQL {
  return (
    esObjeto(valor) &&
    typeof valor.id === 'string' &&
    typeof valor.estado === 'string' &&
    typeof valor.total === 'number' &&
    typeof valor.creadoEn === 'string' &&
    (valor.mesa === null || esMesaGraphQL(valor.mesa)) &&
    Array.isArray(valor.items) &&
    valor.items.every(esItemPedidoGraphQL)
  );
}

function listaPedidosDe(data: unknown): readonly PedidoGraphQL[] {
  if (!esObjeto(data) || !Array.isArray(data.pedidos) || !data.pedidos.every(esPedidoGraphQL)) {
    throw new Error('La respuesta no contiene un arreglo válido en data.pedidos.');
  }
  return data.pedidos;
}

function pedidoMutadoDe(data: unknown): PedidoGraphQL {
  if (!esObjeto(data) || !esPedidoGraphQL(data.cambiarEstadoPedido)) {
    throw new Error('La respuesta no contiene un Pedido válido en data.cambiarEstadoPedido.');
  }
  return data.cambiarEstadoPedido;
}

function construirContexto(usuario: UsuarioSesion | null = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

function usuarioSesion(rol: Rol, id = 1): UsuarioSesion {
  return {
    id,
    username: `usuario_${rol}`,
    rol,
    nombre: `Usuario ${rol}`,
  };
}

function resultadoVacio<T extends QueryResultRow>(): QueryResult<T> {
  return {
    rows: [],
    rowCount: 0,
    command: 'UPDATE',
    oid: 0,
    fields: [],
  };
}

async function ejecutar(
  query: string,
  variables: Record<string, unknown> | undefined,
  usuario: UsuarioSesion | null
) {
  const servidor = crearServidorApollo();
  const respuesta = await servidor.executeOperation(
    { query, variables },
    { contextValue: construirContexto(usuario) }
  );
  if (respuesta.body.kind !== 'single') {
    throw new Error('Se esperaba una respuesta simple.');
  }
  return respuesta.body.singleResult;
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

describe('015 — Nivel Resolvers: Query.pedidos y Mutation.cambiarEstadoPedido con executeOperation', () => {
  const pedidosCreados: number[] = [];

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const pedidoId of pedidosCreados) {
      await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
      await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
    }
    pedidosCreados.length = 0;
  });

  it('CA-1: Query.pedidos rechaza anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN aun con mesaId invalido, y permite BARISTA, MOZO y ADMIN', async () => {
    const espiaQuery = vi.spyOn(db, 'query');
    const combinaciones: ReadonlyArray<Record<string, unknown>> = [
      {},
      { mesaId: 0 },
      { mesaId: -1 },
      { mesaId: -10, estado: 'PENDIENTE' },
    ];

    for (const variables of combinaciones) {
      const resAnon = await ejecutar(QUERY_PEDIDOS, variables, null);
      expect(resAnon.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
      expect(resAnon.errors?.[0]?.message).toBe(
        'Necesitás iniciar sesión para realizar esta operación.'
      );

      const resCliente = await ejecutar(QUERY_PEDIDOS, variables, usuarioSesion('cliente', 10));
      expect(resCliente.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
      expect(resCliente.errors?.[0]?.message).toBe(
        'No tenés permisos para realizar esta operación.'
      );
    }

    expect(espiaQuery).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    const rolesPermitidos: readonly Rol[] = ['barista', 'mozo', 'admin'];
    for (const rol of rolesPermitidos) {
      const resPermitido = await ejecutar(QUERY_PEDIDOS, {}, usuarioSesion(rol, 20));
      expect(resPermitido.errors).toBeUndefined();
      expect(Array.isArray(listaPedidosDe(resPermitido.data))).toBe(true);
    }
  });

  it('CA-2: Mutation.cambiarEstadoPedido rechaza anonimo con UNAUTHENTICATED y CLIENTE o MOZO con FORBIDDEN aun con datos invalidos, y permite BARISTA y ADMIN', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const pedido = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedido.id);

    const espiaQuery = vi.spyOn(db, 'query');
    const variablesPrueba: ReadonlyArray<Record<string, unknown>> = [
      { id: String(pedido.id), estado: 'EN_PREPARACION' },
      { id: 'abc', estado: 'EN_PREPARACION' },
      { id: '0', estado: 'ENTREGADO' },
      { id: String(pedido.id), estado: 'ENTREGADO' },
    ];

    for (const variables of variablesPrueba) {
      const resAnon = await ejecutar(MUTACION_CAMBIAR_ESTADO, variables, null);
      expect(resAnon.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
      expect(resAnon.errors?.[0]?.message).toBe(
        'Necesitás iniciar sesión para realizar esta operación.'
      );

      for (const rolDenegado of ['cliente', 'mozo'] as const) {
        const resDenegado = await ejecutar(
          MUTACION_CAMBIAR_ESTADO,
          variables,
          usuarioSesion(rolDenegado, 30)
        );
        expect(resDenegado.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
        expect(resDenegado.errors?.[0]?.message).toBe(
          'No tenés permisos para realizar esta operación.'
        );
      }
    }

    expect(espiaQuery).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(await leerEstadoEnDb(pedido.id)).toBe('pendiente');

    const resBarista = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'EN_PREPARACION' },
      usuarioSesion('barista', 2)
    );
    expect(resBarista.errors).toBeUndefined();
    expect(pedidoMutadoDe(resBarista.data).estado).toBe('EN_PREPARACION');

    const resAdmin = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'LISTO' },
      usuarioSesion('admin', 1)
    );
    expect(resAdmin.errors).toBeUndefined();
    expect(pedidoMutadoDe(resAdmin.data).estado).toBe('LISTO');
  });

  it('CA-4: Query.pedidos sin filtros devuelve todos los estados y pedidos con y sin mesa en orden FIFO, y filtra por mesaId, estado y ambos', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);
    const barista = usuarioSesion('barista', 2);

    // Se inserta primero un pedido con fecha posterior para probar el orden por creado_en ASC.
    const pCancelado = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'cancelado',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-01T10:30:00.000Z',
    });
    const pPendMesa4 = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 2,
      creadoEnIso: '2032-02-01T10:00:00.000Z',
    });
    const pRestAbierto = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-01T10:05:00.000Z',
    });
    // Igual creado_en para comprobar desempate determinista por id ASC.
    const pEnPrepMesa4 = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-01T10:10:00.000Z',
    });
    const pRestPreparando = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '5',
      mesaId: null,
      estado: 'preparando',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-01T10:10:00.000Z',
    });
    const pListoMesa5 = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'listo',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-01T10:15:00.000Z',
    });
    const pEntregadoBarra = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'entregado',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-01T10:20:00.000Z',
    });

    const idsPropios = new Set(pedidosCreados.map(String));
    const propiosDe = (lista: readonly PedidoGraphQL[]) =>
      lista.filter((p) => idsPropios.has(p.id));

    // Sin filtros y con nulos explícitos
    for (const vars of [{}, { mesaId: null, estado: null }]) {
      const resTodos = await ejecutar(QUERY_PEDIDOS, vars, barista);
      expect(resTodos.errors).toBeUndefined();
      const propios = propiosDe(listaPedidosDe(resTodos.data));

      expect(propios.map((p) => p.id)).toEqual([
        String(pPendMesa4.id),
        String(pRestAbierto.id),
        String(pEnPrepMesa4.id),
        String(pRestPreparando.id),
        String(pListoMesa5.id),
        String(pEntregadoBarra.id),
        String(pCancelado.id),
      ]);
      expect(propios.map((p) => p.estado)).toEqual([
        'PENDIENTE',
        'PENDIENTE',
        'EN_PREPARACION',
        'EN_PREPARACION',
        'LISTO',
        'ENTREGADO',
        'CANCELADO',
      ]);
      expect(propios[0].mesa).toEqual({ id: String(mesa4.id), numero: 4 });
      expect(propios[1].mesa).toBeNull();
      expect(propios[5].mesa).toBeNull();
      expect(propios[0].creadoEn).toMatch(REGEX_ISO_8601);
      expect(propios[0].items).toHaveLength(1);
    }

    // Filtro por mesaId: excluye REST con mesa_id NULL, barra y otras mesas
    const resMesa4 = await ejecutar(QUERY_PEDIDOS, { mesaId: mesa4.id }, barista);
    expect(resMesa4.errors).toBeUndefined();
    expect(propiosDe(listaPedidosDe(resMesa4.data)).map((p) => p.id)).toEqual([
      String(pPendMesa4.id),
      String(pEnPrepMesa4.id),
    ]);

    // Filtro por estado PENDIENTE incluye 'pendiente' y 'abierto'
    const resPendientes = await ejecutar(QUERY_PEDIDOS, { estado: 'PENDIENTE' }, barista);
    expect(resPendientes.errors).toBeUndefined();
    expect(propiosDe(listaPedidosDe(resPendientes.data)).map((p) => p.id)).toEqual([
      String(pPendMesa4.id),
      String(pRestAbierto.id),
    ]);

    // Filtro por estado EN_PREPARACION incluye 'en_preparacion' y 'preparando'
    const resEnPrep = await ejecutar(QUERY_PEDIDOS, { estado: 'EN_PREPARACION' }, barista);
    expect(resEnPrep.errors).toBeUndefined();
    expect(propiosDe(listaPedidosDe(resEnPrep.data)).map((p) => p.id)).toEqual([
      String(pEnPrepMesa4.id),
      String(pRestPreparando.id),
    ]);

    // Filtros combinados mesaId + estado
    const resCombinado = await ejecutar(
      QUERY_PEDIDOS,
      { mesaId: mesa4.id, estado: 'PENDIENTE' },
      barista
    );
    expect(resCombinado.errors).toBeUndefined();
    expect(propiosDe(listaPedidosDe(resCombinado.data)).map((p) => p.id)).toEqual([
      String(pPendMesa4.id),
    ]);
  });

  it('CA-4: Query.pedidos devuelve lista vacia para mesaId inexistente y BAD_USER_INPUT para mesaId 0 o negativo sin consultar la base', async () => {
    const mozo = usuarioSesion('mozo', 3);

    const resInexistente = await ejecutar(QUERY_PEDIDOS, { mesaId: 999 }, mozo);
    expect(resInexistente.errors).toBeUndefined();
    expect(listaPedidosDe(resInexistente.data)).toEqual([]);

    const espiaQuery = vi.spyOn(db, 'query');
    for (const mesaIdInvalido of [0, -1, -25]) {
      const resInvalido = await ejecutar(QUERY_PEDIDOS, { mesaId: mesaIdInvalido }, mozo);
      expect(resInvalido.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resInvalido.errors?.[0]?.message).toBe(
        'El identificador de la mesa debe ser un entero positivo.'
      );
      expect(resInvalido.errors?.[0]?.message).not.toContain(String(mesaIdInvalido));
    }

    const resOverflow = await ejecutar(QUERY_PEDIDOS, { mesaId: 2147483648 }, mozo);
    expect(resOverflow.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resOverflow.errors?.[0]?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(resOverflow.errors?.[0]?.message).not.toContain('2147483648');

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-2: Mutation.cambiarEstadoPedido ejecuta flujo completo PENDIENTE a ENTREGADO y cancelacion desde PENDIENTE para BARISTA y ADMIN, incluyendo pedido REST en abierto', async () => {
    const espresso = await buscarProducto('Espresso Mediano Colombia');
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const barista = usuarioSesion('barista', 2);
    const admin = usuarioSesion('admin', 1);

    // Flujo completo PENDIENTE -> EN_PREPARACION -> LISTO -> ENTREGADO
    const pedido = await crearPedido({
      mesaId: mesa4.id,
      items: [
        { productoId: espresso.id, cantidad: 1 },
        { productoId: muffin.id, cantidad: 2 },
      ],
    });
    pedidosCreados.push(pedido.id);

    const paso1 = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'EN_PREPARACION' },
      barista
    );
    expect(paso1.errors).toBeUndefined();
    const p1 = pedidoMutadoDe(paso1.data);
    expect(p1.id).toBe(String(pedido.id));
    expect(p1.estado).toBe('EN_PREPARACION');
    expect(p1.mesa).toEqual({ id: String(mesa4.id), numero: 4 });
    expect(p1.total).toBe(espresso.precio + 2 * muffin.precio);
    expect(p1.items).toHaveLength(2);
    expect(p1.creadoEn).toMatch(REGEX_ISO_8601);
    expect(await leerEstadoEnDb(pedido.id)).toBe('en_preparacion');

    const paso2 = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'LISTO' },
      admin
    );
    expect(paso2.errors).toBeUndefined();
    expect(pedidoMutadoDe(paso2.data).estado).toBe('LISTO');
    expect(await leerEstadoEnDb(pedido.id)).toBe('listo');

    const paso3 = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedido.id), estado: 'ENTREGADO' },
      barista
    );
    expect(paso3.errors).toBeUndefined();
    expect(pedidoMutadoDe(paso3.data).estado).toBe('ENTREGADO');
    expect(await leerEstadoEnDb(pedido.id)).toBe('entregado');

    // Cancelación desde PENDIENTE por ADMIN
    const pedidoCancelar = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedidoCancelar.id);

    const resCancelado = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedidoCancelar.id), estado: 'CANCELADO' },
      admin
    );
    expect(resCancelado.errors).toBeUndefined();
    const pCancelado = pedidoMutadoDe(resCancelado.data);
    expect(pCancelado.estado).toBe('CANCELADO');
    expect(pCancelado.mesa).toBeNull();
    expect(await leerEstadoEnDb(pedidoCancelar.id)).toBe('cancelado');

    // Continuidad de pedido heredado de REST en 'abierto' con mesa_id NULL
    const pedidoRest = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-02T10:00:00.000Z',
    });

    const restPaso1 = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedidoRest.id), estado: 'EN_PREPARACION' },
      barista
    );
    expect(restPaso1.errors).toBeUndefined();
    const pRest1 = pedidoMutadoDe(restPaso1.data);
    expect(pRest1.estado).toBe('EN_PREPARACION');
    expect(pRest1.mesa).toBeNull();
    expect(await leerEstadoEnDb(pedidoRest.id)).toBe('en_preparacion');

    const restPaso2 = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedidoRest.id), estado: 'LISTO' },
      admin
    );
    expect(restPaso2.errors).toBeUndefined();
    expect(pedidoMutadoDe(restPaso2.data).estado).toBe('LISTO');
    expect(await leerEstadoEnDb(pedidoRest.id)).toBe('listo');
  });

  it('CA-3: Mutation.cambiarEstadoPedido rechaza transiciones ilegales e idempotentes con BAD_USER_INPUT, id no numerico con BAD_USER_INPUT e id inexistente con NOT_FOUND', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const barista = usuarioSesion('barista', 2);

    const transicionesIlegales: ReadonlyArray<{
      estadoDb: string;
      destino: EstadoPedido;
    }> = [
      { estadoDb: 'pendiente', destino: 'PENDIENTE' },
      { estadoDb: 'pendiente', destino: 'LISTO' },
      { estadoDb: 'pendiente', destino: 'ENTREGADO' },
      { estadoDb: 'en_preparacion', destino: 'EN_PREPARACION' },
      { estadoDb: 'en_preparacion', destino: 'CANCELADO' },
      { estadoDb: 'en_preparacion', destino: 'PENDIENTE' },
      { estadoDb: 'listo', destino: 'LISTO' },
      { estadoDb: 'listo', destino: 'EN_PREPARACION' },
      { estadoDb: 'listo', destino: 'CANCELADO' },
      { estadoDb: 'entregado', destino: 'PENDIENTE' },
      { estadoDb: 'entregado', destino: 'ENTREGADO' },
      { estadoDb: 'cancelado', destino: 'PENDIENTE' },
      { estadoDb: 'cancelado', destino: 'CANCELADO' },
    ];

    for (const caso of transicionesIlegales) {
      const pedido = await insertarPedidoDirectoConItem(pedidosCreados, {
        mesa: null,
        mesaId: null,
        estado: caso.estadoDb,
        producto: muffin,
        cantidad: 1,
        creadoEnIso: '2032-02-03T10:00:00.000Z',
      });

      const res = await ejecutar(
        MUTACION_CAMBIAR_ESTADO,
        { id: String(pedido.id), estado: caso.destino },
        barista
      );
      expect(res.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(res.errors?.[0]?.message).toBe(
        'La transición de estado solicitada no está permitida.'
      );
      expect(await leerEstadoEnDb(pedido.id)).toBe(caso.estadoDb);
    }

    const espiaQuery = vi.spyOn(db, 'query');
    const idsInvalidos = [
      '',
      'abc',
      '0',
      '-1',
      '1.5',
      '01',
      '2147483648',
      '1; DROP TABLE pedidos',
      '<script>alert(1)</script>',
    ];
    for (const id of idsInvalidos) {
      const resInvalido = await ejecutar(
        MUTACION_CAMBIAR_ESTADO,
        { id, estado: 'EN_PREPARACION' },
        barista
      );
      expect(resInvalido.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
      expect(resInvalido.errors?.[0]?.message).toBe('El identificador del pedido no es válido.');
      if (id.length > 0) {
        expect(resInvalido.errors?.[0]?.message).not.toContain(id);
      }
    }
    expect(espiaQuery).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    for (const idInexistente of ['999999', '2147483647']) {
      const resNoEncontrado = await ejecutar(
        MUTACION_CAMBIAR_ESTADO,
        { id: idInexistente, estado: 'EN_PREPARACION' },
        barista
      );
      expect(resNoEncontrado.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
      expect(resNoEncontrado.errors?.[0]?.message).toBe('El pedido solicitado no existe.');
    }
  });

  it('CA-5: Mutation.cambiarEstadoPedido traduce conflicto de concurrencia a BAD_USER_INPUT con mensaje especifico sin sobrescribir el estado', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const barista = usuarioSesion('barista', 2);

    // Escenario A: otro barista canceló el pedido entre la lectura y el UPDATE condicionado.
    const pedidoConflicto = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-04T10:00:00.000Z',
    });

    const queryOriginal = db.query;
    vi.spyOn(db, 'query').mockImplementation((async <
      T extends QueryResultRow = QueryResultRow,
    >(
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResult<T>> => {
      if (sql.toUpperCase().includes('UPDATE PEDIDOS')) {
        await queryOriginal('UPDATE pedidos SET estado = $1 WHERE id = $2', [
          'cancelado',
          pedidoConflicto.id,
        ]);
        return resultadoVacio<T>();
      }
      return queryOriginal<T>(sql, params);
    }) as typeof db.query);

    const resConflicto = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedidoConflicto.id), estado: 'EN_PREPARACION' },
      barista
    );
    expect(resConflicto.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resConflicto.errors?.[0]?.message).toBe(
      'El estado del pedido cambió antes de aplicar la actualización.'
    );

    vi.restoreAllMocks();
    expect(await leerEstadoEnDb(pedidoConflicto.id)).toBe('cancelado');

    // Escenario B: el pedido fue eliminado antes del UPDATE condicionado -> NOT_FOUND.
    const pedidoEliminado = await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-04T10:05:00.000Z',
    });

    const queryOriginalB = db.query;
    vi.spyOn(db, 'query').mockImplementation((async <
      T extends QueryResultRow = QueryResultRow,
    >(
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResult<T>> => {
      if (sql.toUpperCase().includes('UPDATE PEDIDOS')) {
        await queryOriginalB('DELETE FROM pedido_items WHERE pedido_id = $1', [
          pedidoEliminado.id,
        ]);
        await queryOriginalB('DELETE FROM pedidos WHERE id = $1', [pedidoEliminado.id]);
        return resultadoVacio<T>();
      }
      return queryOriginalB<T>(sql, params);
    }) as typeof db.query);

    const resEliminado = await ejecutar(
      MUTACION_CAMBIAR_ESTADO,
      { id: String(pedidoEliminado.id), estado: 'EN_PREPARACION' },
      barista
    );
    expect(resEliminado.errors?.[0]?.extensions?.code).toBe('NOT_FOUND');
    expect(resEliminado.errors?.[0]?.message).toBe('El pedido solicitado no existe.');
  });

  it('CA-6: Query.pedidos rechaza payload SQLi en variable mesaId para rol autorizado con BAD_USER_INPUT y mensaje generico sin reflejar entrada ni tocar la base', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa2 = await buscarMesaPorNumero(2);
    const mesa3 = await buscarMesaPorNumero(3);

    await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '2',
      mesaId: mesa2.id,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-05T10:00:00.000Z',
    });
    await insertarPedidoDirectoConItem(pedidosCreados, {
      mesa: '3',
      mesaId: mesa3.id,
      estado: 'pendiente',
      producto: muffin,
      cantidad: 1,
      creadoEnIso: '2032-02-05T10:05:00.000Z',
    });

    const payloadSqli = "' OR '1'='1";
    const espiaQuery = vi.spyOn(db, 'query');

    for (const rol of ['barista', 'mozo', 'admin'] as const) {
      const res = await ejecutar(QUERY_PEDIDOS, { mesaId: payloadSqli }, usuarioSesion(rol, 5));

      expect(res.data).toBeUndefined();
      expect(res.errors).toBeDefined();
      expect(res.errors?.[0]?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
      expect(res.errors?.[0]?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);

      const textoError = JSON.stringify(res.errors);
      expect(textoError).not.toContain(payloadSqli);
      expect(textoError).not.toContain("'1'='1");
      expect(textoError).not.toContain('$mesaId');
    }

    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
