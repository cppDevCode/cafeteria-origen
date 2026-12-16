import type { QueryResult, QueryResultRow } from 'pg';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import type { EstadoPedido } from '../../src/graphql/generated/types';
import {
  esquemaCambiarEstadoPedido,
  esquemaEstadoPedido,
  esquemaFiltroPedidos,
  estadoDominioAGraphQL as estadoDominioAGraphQLReexportado,
  MENSAJE_INPUT_INVALIDO,
} from '../../src/graphql/resolvers/pedido.resolvers';
import { inicializarBase } from '../../src/inicializar';
import { listar as listarProductos } from '../../src/services/catalogo.service';
import {
  cambiarEstadoPedido,
  crearPedido,
  estadoDominioAGraphQL,
  esTransicionValida,
  FORMAS_DB_POR_ESTADO,
  listarPedidos,
  MENSAJE_CONFLICTO_CONCURRENCIA,
  MENSAJE_ESTADO_PEDIDO_INVALIDO,
  MENSAJE_MESA_ID_INVALIDO,
  MENSAJE_PEDIDO_ID_INVALIDO,
  MENSAJE_PEDIDO_NO_ENCONTRADO,
  MENSAJE_TRANSICION_INVALIDA,
  TRANSICIONES_VALIDAS,
  validarTransicionEstado,
} from '../../src/services/pedidos.service';
import type { Mesa, Pedido, ProductoConPrecio } from '../../src/tipos';
import { ErrorValidacion } from '../../src/validacion';

const TODOS_LOS_ESTADOS: readonly EstadoPedido[] = [
  'PENDIENTE',
  'EN_PREPARACION',
  'LISTO',
  'ENTREGADO',
  'CANCELADO',
];

const TRANSICIONES_PERMITIDAS: ReadonlyArray<readonly [EstadoPedido, EstadoPedido]> = [
  ['PENDIENTE', 'EN_PREPARACION'],
  ['PENDIENTE', 'CANCELADO'],
  ['EN_PREPARACION', 'LISTO'],
  ['LISTO', 'ENTREGADO'],
];

interface ErrorRechazo {
  readonly mensaje: string;
  readonly codigo: unknown;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function errorDeRechazo(accion: () => unknown): ErrorRechazo {
  try {
    accion();
  } catch (err: unknown) {
    const mensaje = err instanceof Error ? err.message : '';
    const codigo =
      esObjeto(err) && esObjeto(err.extensions) ? err.extensions.code : undefined;
    return { mensaje, codigo };
  }
  throw new Error('Se esperaba que la validación rechazara la entrada.');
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

async function insertarPedidoDirecto(
  pedidosCreados: number[],
  datos: {
    mesa: string | null;
    mesaId: number | null;
    estado: string;
    total: number;
    creadoEnIso: string;
  }
): Promise<Pedido> {
  const { rows } = await db.query<Pedido>(
    `INSERT INTO pedidos (mesa, mesa_id, cliente, estado, total, creado_en)
     VALUES ($1, $2, NULL, $3, $4, $5::timestamptz)
     RETURNING *`,
    [datos.mesa, datos.mesaId, datos.estado, datos.total, datos.creadoEnIso]
  );
  const pedido = rows[0];
  pedidosCreados.push(pedido.id);
  return pedido;
}

async function leerEstadoEnDb(pedidoId: number): Promise<string | null> {
  const { rows } = await db.query<{ estado: string }>(
    'SELECT estado FROM pedidos WHERE id = $1',
    [pedidoId]
  );
  return rows[0]?.estado ?? null;
}

describe('015 — Nivel Unitario: máquina de estados, traductor de estado, esquemas Zod y pedidos.service', () => {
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

  it('CA-2: esTransicionValida y validarTransicionEstado aceptan unicamente las 4 transiciones permitidas del flujo', () => {
    expect(MENSAJE_ESTADO_PEDIDO_INVALIDO).toBe('El estado del pedido indicado no es válido.');
    expect(MENSAJE_PEDIDO_NO_ENCONTRADO).toBe('El pedido solicitado no existe.');
    expect(MENSAJE_TRANSICION_INVALIDA).toBe(
      'La transición de estado solicitada no está permitida.'
    );
    expect(MENSAJE_CONFLICTO_CONCURRENCIA).toBe(
      'El estado del pedido cambió antes de aplicar la actualización.'
    );

    expect(TRANSICIONES_VALIDAS).toEqual({
      PENDIENTE: ['EN_PREPARACION', 'CANCELADO'],
      EN_PREPARACION: ['LISTO'],
      LISTO: ['ENTREGADO'],
      ENTREGADO: [],
      CANCELADO: [],
    });

    for (const [actual, destino] of TRANSICIONES_PERMITIDAS) {
      expect(esTransicionValida(actual, destino)).toBe(true);
      expect(() => validarTransicionEstado(actual, destino)).not.toThrow();
    }
  });

  it('CA-3: esTransicionValida y validarTransicionEstado rechazan transiciones ilegales, estados terminales y repeticion del mismo estado', () => {
    const permitidas = new Set(
      TRANSICIONES_PERMITIDAS.map(([actual, destino]) => `${actual}->${destino}`)
    );

    let totalValidas = 0;
    let totalInvalidas = 0;

    for (const actual of TODOS_LOS_ESTADOS) {
      for (const destino of TODOS_LOS_ESTADOS) {
        const clave = `${actual}->${destino}`;
        if (permitidas.has(clave)) {
          totalValidas += 1;
          continue;
        }

        totalInvalidas += 1;
        expect(esTransicionValida(actual, destino)).toBe(false);
        expect(() => validarTransicionEstado(actual, destino)).toThrow(
          new ErrorValidacion(MENSAJE_TRANSICION_INVALIDA)
        );
      }
    }

    expect(totalValidas).toBe(4);
    expect(totalInvalidas).toBe(21);
  });

  it('CA-2: estadoDominioAGraphQL traduce formas canonicas, heredadas de REST y mayusculas normalizando con toLowerCase', () => {
    expect(estadoDominioAGraphQLReexportado).toBe(estadoDominioAGraphQL);

    expect(FORMAS_DB_POR_ESTADO).toEqual({
      PENDIENTE: ['pendiente', 'abierto'],
      EN_PREPARACION: ['en_preparacion', 'preparando'],
      LISTO: ['listo'],
      ENTREGADO: ['entregado'],
      CANCELADO: ['cancelado'],
    });

    const casosValidos: ReadonlyArray<readonly [string, EstadoPedido]> = [
      ['pendiente', 'PENDIENTE'],
      ['abierto', 'PENDIENTE'],
      ['PENDIENTE', 'PENDIENTE'],
      ['ABIERTO', 'PENDIENTE'],
      ['Pendiente', 'PENDIENTE'],
      ['Abierto', 'PENDIENTE'],
      ['en_preparacion', 'EN_PREPARACION'],
      ['preparando', 'EN_PREPARACION'],
      ['EN_PREPARACION', 'EN_PREPARACION'],
      ['PREPARANDO', 'EN_PREPARACION'],
      ['En_Preparacion', 'EN_PREPARACION'],
      ['Preparando', 'EN_PREPARACION'],
      ['listo', 'LISTO'],
      ['LISTO', 'LISTO'],
      ['Listo', 'LISTO'],
      ['entregado', 'ENTREGADO'],
      ['ENTREGADO', 'ENTREGADO'],
      ['Entregado', 'ENTREGADO'],
      ['cancelado', 'CANCELADO'],
      ['CANCELADO', 'CANCELADO'],
      ['Cancelado', 'CANCELADO'],
    ];

    for (const [entrada, esperado] of casosValidos) {
      expect(estadoDominioAGraphQL(entrada)).toBe(esperado);
    }

    const casosInvalidos = [
      '',
      'desconocido',
      ' pendiente ',
      'cerrado',
      'toString',
      'constructor',
      '__proto__',
    ];
    for (const invalido of casosInvalidos) {
      expect(() => estadoDominioAGraphQL(invalido)).toThrow(Error);
    }
  });

  it('CA-4: listarPedidos sin filtros devuelve todos los pedidos en todos los estados, con y sin mesa e incluidos REST, ordenados por creado_en ASC e id ASC', async () => {
    const mesa2 = await buscarMesaPorNumero(2);
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);

    // Se inserta primero un pedido con timestamp posterior para comprobar que el orden es por creado_en ASC y no por id.
    const pCanceladoTarde = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'cancelado',
      total: 2500,
      creadoEnIso: '2032-01-10T10:30:00.000Z',
    });
    const pPendientePrimero = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '2',
      mesaId: mesa2.id,
      estado: 'pendiente',
      total: 5000,
      creadoEnIso: '2032-01-10T10:00:00.000Z',
    });
    const pRestAbierto = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '2',
      mesaId: null,
      estado: 'abierto',
      total: 3000,
      creadoEnIso: '2032-01-10T10:05:00.000Z',
    });
    // Dos pedidos con idéntico creado_en para comprobar el desempate determinista por id ASC.
    const pBarraEnPrep = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'en_preparacion',
      total: 4000,
      creadoEnIso: '2032-01-10T10:10:00.000Z',
    });
    const pRestPreparando = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '3',
      mesaId: null,
      estado: 'preparando',
      total: 4500,
      creadoEnIso: '2032-01-10T10:10:00.000Z',
    });
    const pListo = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'listo',
      total: 6000,
      creadoEnIso: '2032-01-10T10:15:00.000Z',
    });
    const pEntregado = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'entregado',
      total: 7000,
      creadoEnIso: '2032-01-10T10:20:00.000Z',
    });

    const idsPropios = new Set(pedidosCreados);
    const ordenEsperado = [
      pPendientePrimero.id,
      pRestAbierto.id,
      pBarraEnPrep.id,
      pRestPreparando.id,
      pListo.id,
      pEntregado.id,
      pCanceladoTarde.id,
    ];

    const sinArg: Pedido[] = await listarPedidos();
    const objetoVacio: Pedido[] = await listarPedidos({});
    const nulos: Pedido[] = await listarPedidos({ mesaId: null, estado: null });

    for (const resultado of [sinArg, objetoVacio, nulos]) {
      const filtradosPropios = resultado.filter((p: Pedido) => idsPropios.has(p.id));
      expect(filtradosPropios.map((p: Pedido) => p.id)).toEqual(ordenEsperado);
    }
  });

  it('CA-4: listarPedidos filtra por mesaId usando solo mesa_id, devuelve lista vacia ante mesa inexistente y rechaza mesaId no positivo', async () => {
    const mesa2 = await buscarMesaPorNumero(2);
    const mesa3 = await buscarMesaPorNumero(3);

    const pMesa2Tarde = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '2',
      mesaId: mesa2.id,
      estado: 'listo',
      total: 5000,
      creadoEnIso: '2032-01-11T10:15:00.000Z',
    });
    const pMesa2Temprano = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '2',
      mesaId: mesa2.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-11T10:00:00.000Z',
    });
    // Pedido heredado de REST con texto mesa = '2' pero mesa_id = NULL: NO debe coincidir al filtrar por mesaId.
    const pRestTextoMesa2 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '2',
      mesaId: null,
      estado: 'abierto',
      total: 3500,
      creadoEnIso: '2032-01-11T10:05:00.000Z',
    });
    const pBarra = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-11T10:02:00.000Z',
    });
    const pMesa3 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '3',
      mesaId: mesa3.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-11T10:01:00.000Z',
    });

    const idsPropios = new Set(pedidosCreados);
    const deMesa2: Pedido[] = await listarPedidos({ mesaId: mesa2.id });
    for (const fila of deMesa2) {
      expect(fila.mesa_id).toBe(mesa2.id);
    }

    const idsDeMesa2Propios = deMesa2
      .filter((p: Pedido) => idsPropios.has(p.id))
      .map((p: Pedido) => p.id);
    expect(idsDeMesa2Propios).toEqual([pMesa2Temprano.id, pMesa2Tarde.id]);
    expect(idsDeMesa2Propios).not.toContain(pRestTextoMesa2.id);
    expect(idsDeMesa2Propios).not.toContain(pBarra.id);
    expect(idsDeMesa2Propios).not.toContain(pMesa3.id);

    const mesaInexistente = await listarPedidos({ mesaId: 999 });
    expect(mesaInexistente).toEqual([]);

    const espiaQuery = vi.spyOn(db, 'query');
    for (const mesaIdInvalido of [0, -1, 1.5, 2147483648]) {
      await expect(listarPedidos({ mesaId: mesaIdInvalido })).rejects.toThrow(
        new ErrorValidacion(MENSAJE_MESA_ID_INVALIDO)
      );
    }
    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-4: listarPedidos filtra por estado contemplando formas canonicas y heredadas de REST y combina mesaId con estado', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);

    const pPendMesa4 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-12T10:00:00.000Z',
    });
    const pAbiertoRest = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      total: 2500,
      creadoEnIso: '2032-01-12T10:05:00.000Z',
    });
    const pEnPrepMesa4 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      total: 2500,
      creadoEnIso: '2032-01-12T10:10:00.000Z',
    });
    const pPreparandoRest = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: null,
      estado: 'preparando',
      total: 2500,
      creadoEnIso: '2032-01-12T10:15:00.000Z',
    });
    const pPendMesa5 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-12T10:20:00.000Z',
    });
    const pListoMesa4 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'listo',
      total: 2500,
      creadoEnIso: '2032-01-12T10:25:00.000Z',
    });
    const pCanceladoMesa4 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'cancelado',
      total: 2500,
      creadoEnIso: '2032-01-12T10:30:00.000Z',
    });

    const idsPropios = new Set(pedidosCreados);
    const filtrarPropios = (lista: Pedido[]) =>
      lista.filter((p) => idsPropios.has(p.id)).map((p) => p.id);

    expect(filtrarPropios(await listarPedidos({ estado: 'PENDIENTE' }))).toEqual([
      pPendMesa4.id,
      pAbiertoRest.id,
      pPendMesa5.id,
    ]);
    expect(filtrarPropios(await listarPedidos({ estado: 'EN_PREPARACION' }))).toEqual([
      pEnPrepMesa4.id,
      pPreparandoRest.id,
    ]);
    expect(filtrarPropios(await listarPedidos({ estado: 'LISTO' }))).toEqual([pListoMesa4.id]);
    expect(filtrarPropios(await listarPedidos({ estado: 'CANCELADO' }))).toEqual([
      pCanceladoMesa4.id,
    ]);

    expect(
      filtrarPropios(await listarPedidos({ mesaId: mesa4.id, estado: 'PENDIENTE' }))
    ).toEqual([pPendMesa4.id]);
    expect(
      filtrarPropios(await listarPedidos({ mesaId: mesa4.id, estado: 'EN_PREPARACION' }))
    ).toEqual([pEnPrepMesa4.id]);
  });

  it('CA-2: cambiarEstadoPedido actualiza el pedido en minusculas canonicas incluyendo pedidos heredados en abierto y preparando', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);

    // Flujo completo desde pedido creado por GraphQL en 'pendiente'
    const pedidoFlujo = await crearPedido({
      mesaId: mesa4.id,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedidoFlujo.id);

    const enPrep = await cambiarEstadoPedido(pedidoFlujo.id, 'EN_PREPARACION');
    expect(enPrep?.estado).toBe('en_preparacion');
    expect(await leerEstadoEnDb(pedidoFlujo.id)).toBe('en_preparacion');

    const listo = await cambiarEstadoPedido(pedidoFlujo.id, 'LISTO');
    expect(listo?.estado).toBe('listo');
    expect(await leerEstadoEnDb(pedidoFlujo.id)).toBe('listo');

    const entregado = await cambiarEstadoPedido(pedidoFlujo.id, 'ENTREGADO');
    expect(entregado?.estado).toBe('entregado');
    expect(await leerEstadoEnDb(pedidoFlujo.id)).toBe('entregado');

    // Cancelación desde 'pendiente'
    const pedidoCancelar = await crearPedido({
      mesaId: null,
      items: [{ productoId: muffin.id, cantidad: 1 }],
    });
    pedidosCreados.push(pedidoCancelar.id);

    const cancelado = await cambiarEstadoPedido(pedidoCancelar.id, 'CANCELADO');
    expect(cancelado?.estado).toBe('cancelado');
    expect(await leerEstadoEnDb(pedidoCancelar.id)).toBe('cancelado');

    // Pedido heredado de REST en 'abierto' -> 'en_preparacion' -> 'listo'
    const pedidoRestAbierto = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      total: 2500,
      creadoEnIso: '2032-01-13T10:00:00.000Z',
    });

    const restEnPrep = await cambiarEstadoPedido(pedidoRestAbierto.id, 'EN_PREPARACION');
    expect(restEnPrep?.estado).toBe('en_preparacion');
    expect(await leerEstadoEnDb(pedidoRestAbierto.id)).toBe('en_preparacion');

    const restListo = await cambiarEstadoPedido(pedidoRestAbierto.id, 'LISTO');
    expect(restListo?.estado).toBe('listo');
    expect(await leerEstadoEnDb(pedidoRestAbierto.id)).toBe('listo');

    // Pedido heredado de REST en 'abierto' -> 'cancelado'
    const pedidoRestAbiertoCancelar = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: null,
      estado: 'abierto',
      total: 2500,
      creadoEnIso: '2032-01-13T10:05:00.000Z',
    });

    const restCancelado = await cambiarEstadoPedido(pedidoRestAbiertoCancelar.id, 'CANCELADO');
    expect(restCancelado?.estado).toBe('cancelado');
    expect(await leerEstadoEnDb(pedidoRestAbiertoCancelar.id)).toBe('cancelado');

    // Pedido heredado de REST en 'preparando' -> 'listo'
    const pedidoRestPreparando = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '6',
      mesaId: null,
      estado: 'preparando',
      total: 2500,
      creadoEnIso: '2032-01-13T10:10:00.000Z',
    });

    const restPreparandoListo = await cambiarEstadoPedido(pedidoRestPreparando.id, 'LISTO');
    expect(restPreparandoListo?.estado).toBe('listo');
    expect(await leerEstadoEnDb(pedidoRestPreparando.id)).toBe('listo');
  });

  it('CA-3: cambiarEstadoPedido devuelve null si el id no existe y rechaza transiciones ilegales o ids invalidos sin modificar la base', async () => {
    expect(await cambiarEstadoPedido(999999, 'EN_PREPARACION')).toBeNull();
    expect(await cambiarEstadoPedido(2147483647, 'EN_PREPARACION')).toBeNull();

    const espiaIdsInvalidos = vi.spyOn(db, 'query');
    for (const idInvalido of [0, -1, 1.5, 2147483648, Number.NaN]) {
      await expect(cambiarEstadoPedido(idInvalido, 'EN_PREPARACION')).rejects.toThrow(
        new ErrorValidacion(MENSAJE_PEDIDO_ID_INVALIDO)
      );
    }
    expect(espiaIdsInvalidos).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    const casosIlegales: ReadonlyArray<{
      estadoInicial: string;
      destino: EstadoPedido;
    }> = [
      { estadoInicial: 'pendiente', destino: 'PENDIENTE' },
      { estadoInicial: 'pendiente', destino: 'LISTO' },
      { estadoInicial: 'pendiente', destino: 'ENTREGADO' },
      { estadoInicial: 'en_preparacion', destino: 'EN_PREPARACION' },
      { estadoInicial: 'en_preparacion', destino: 'CANCELADO' },
      { estadoInicial: 'en_preparacion', destino: 'PENDIENTE' },
      { estadoInicial: 'listo', destino: 'LISTO' },
      { estadoInicial: 'listo', destino: 'EN_PREPARACION' },
      { estadoInicial: 'listo', destino: 'CANCELADO' },
      { estadoInicial: 'entregado', destino: 'PENDIENTE' },
      { estadoInicial: 'entregado', destino: 'ENTREGADO' },
      { estadoInicial: 'cancelado', destino: 'EN_PREPARACION' },
      { estadoInicial: 'cancelado', destino: 'CANCELADO' },
    ];

    for (const caso of casosIlegales) {
      const pedido = await insertarPedidoDirecto(pedidosCreados, {
        mesa: null,
        mesaId: null,
        estado: caso.estadoInicial,
        total: 2500,
        creadoEnIso: '2032-01-14T10:00:00.000Z',
      });

      await expect(cambiarEstadoPedido(pedido.id, caso.destino)).rejects.toThrow(
        new ErrorValidacion(MENSAJE_TRANSICION_INVALIDA)
      );
      expect(await leerEstadoEnDb(pedido.id)).toBe(caso.estadoInicial);
    }
  });

  it('CA-5: cambiarEstadoPedido rechaza con conflicto concurrente si el UPDATE condicionado devuelve 0 filas y el pedido cambio de estado, y devuelve null si fue eliminado', async () => {
    // Escenario A: otro barista actualizó el estado a 'en_preparacion' antes del UPDATE condicionado.
    const pedidoConflicto = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-15T10:00:00.000Z',
    });

    const queryOriginal = db.query;
    const espiaConflicto = vi.spyOn(db, 'query').mockImplementation((async <
      T extends QueryResultRow = QueryResultRow,
    >(
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResult<T>> => {
      if (sql.toUpperCase().includes('UPDATE PEDIDOS')) {
        await queryOriginal('UPDATE pedidos SET estado = $1 WHERE id = $2', [
          'en_preparacion',
          pedidoConflicto.id,
        ]);
        return resultadoVacio<T>();
      }
      return queryOriginal<T>(sql, params);
    }) as typeof db.query);

    await expect(cambiarEstadoPedido(pedidoConflicto.id, 'EN_PREPARACION')).rejects.toThrow(
      new ErrorValidacion(MENSAJE_CONFLICTO_CONCURRENCIA)
    );

    const llamadaUpdate = espiaConflicto.mock.calls.find(([sql]) =>
      sql.toUpperCase().includes('UPDATE PEDIDOS')
    );
    expect(llamadaUpdate).toBeDefined();
    expect(llamadaUpdate?.[1]).toEqual(['en_preparacion', pedidoConflicto.id, 'pendiente']);

    vi.restoreAllMocks();
    expect(await leerEstadoEnDb(pedidoConflicto.id)).toBe('en_preparacion');

    // Escenario B: el pedido fue eliminado entre la lectura inicial y el UPDATE condicionado.
    const pedidoEliminado = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-15T10:05:00.000Z',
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

    const resultadoEliminado = await cambiarEstadoPedido(pedidoEliminado.id, 'EN_PREPARACION');
    expect(resultadoEliminado).toBeNull();
  });

  it('CA-6: listarPedidos y cambiarEstadoPedido ejecutan consultas SQL 100% parametrizadas sin interpolacion ni ANY', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const pedido = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2032-01-16T10:00:00.000Z',
    });

    const espiaQuery = vi.spyOn(db, 'query');

    await listarPedidos();
    await listarPedidos({ mesaId: mesa4.id });
    await listarPedidos({ estado: 'PENDIENTE' });
    await listarPedidos({ estado: 'EN_PREPARACION' });
    await listarPedidos({ estado: 'LISTO' });
    await listarPedidos({ mesaId: mesa4.id, estado: 'PENDIENTE' });
    await cambiarEstadoPedido(pedido.id, 'EN_PREPARACION');

    expect(espiaQuery).toHaveBeenCalled();

    for (const [sql, params] of espiaQuery.mock.calls) {
      expect(sql).not.toContain('${');
      expect(sql.toUpperCase()).not.toMatch(/\bANY\s*\(/);
      expect(sql).not.toContain("'pendiente'");
      expect(sql).not.toContain("'abierto'");
      expect(sql).not.toContain("'en_preparacion'");
      expect(sql).not.toContain("'preparando'");
      expect(sql).not.toContain("'listo'");

      if (sql.toUpperCase().includes('WHERE')) {
        expect(sql).toContain('$1');
        expect(Array.isArray(params)).toBe(true);
        expect((params ?? []).length).toBeGreaterThan(0);
      }
    }
  });

  it('CA-4: esquemaFiltroPedidos acepta mesaId y estado opcionales y rechaza mesaId 0, negativo, overflow INT4 o estado invalido en castellano', () => {
    expect(validarConZod(esquemaFiltroPedidos, {})).toEqual({});
    expect(validarConZod(esquemaFiltroPedidos, { mesaId: null, estado: null })).toEqual({
      mesaId: null,
      estado: null,
    });
    expect(
      validarConZod(esquemaFiltroPedidos, { mesaId: 2147483647, estado: 'EN_PREPARACION' })
    ).toEqual({
      mesaId: 2147483647,
      estado: 'EN_PREPARACION',
    });

    for (const estado of TODOS_LOS_ESTADOS) {
      expect(validarConZod(esquemaEstadoPedido, estado)).toBe(estado);
      expect(validarConZod(esquemaFiltroPedidos, { estado })).toEqual({ estado });
    }

    for (const mesaId of [0, -1, -50, 1.5, 2147483648, 9999999999]) {
      const error = errorDeRechazo(() => validarConZod(esquemaFiltroPedidos, { mesaId }));
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_MESA_ID_INVALIDO);
      expect(error.mensaje).not.toContain(String(mesaId));
    }

    const estadosInvalidos = [
      '',
      'abierto',
      'pendiente',
      'preparando',
      'INVALIDO',
      '<script>alert(1)</script>',
    ];
    for (const estado of estadosInvalidos) {
      const error = errorDeRechazo(() => validarConZod(esquemaFiltroPedidos, { estado }));
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_ESTADO_PEDIDO_INVALIDO);
      if (estado.length > 0) {
        expect(error.mensaje).not.toContain(estado);
      }
    }

    const conCampoExtra = errorDeRechazo(() =>
      validarConZod(esquemaFiltroPedidos, { mesaId: 1, extra: 'no_permitido' })
    );
    expect(conCampoExtra.codigo).toBe('BAD_USER_INPUT');
    expect(conCampoExtra.mensaje).toBe(MENSAJE_INPUT_INVALIDO);
  });

  it('CA-3: esquemaCambiarEstadoPedido rechaza id invalido o estado invalido con mensajes en castellano sin reflejar la entrada', () => {
    expect(
      validarConZod(esquemaCambiarEstadoPedido, { id: '1', estado: 'EN_PREPARACION' })
    ).toEqual({
      id: '1',
      estado: 'EN_PREPARACION',
    });
    expect(
      validarConZod(esquemaCambiarEstadoPedido, { id: '2147483647', estado: 'CANCELADO' })
    ).toEqual({
      id: '2147483647',
      estado: 'CANCELADO',
    });

    const idsInvalidos = [
      '',
      'abc',
      '0',
      '-1',
      '1.5',
      '01',
      ' 1 ',
      '2147483648',
      '9999999999',
      '1; DROP TABLE pedidos',
      '<script>alert(1)</script>',
    ];
    for (const id of idsInvalidos) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaCambiarEstadoPedido, { id, estado: 'EN_PREPARACION' })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_PEDIDO_ID_INVALIDO);
      if (id.length > 0) {
        expect(error.mensaje).not.toContain(id);
      }
    }

    const estadosInvalidos = [
      '',
      'abierto',
      'pendiente',
      'LISTO_YA',
      '<script>alert(1)</script>',
    ];
    for (const estado of estadosInvalidos) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaCambiarEstadoPedido, { id: '1', estado })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_ESTADO_PEDIDO_INVALIDO);
      if (estado.length > 0) {
        expect(error.mensaje).not.toContain(estado);
      }
    }

    const conCampoExtra = errorDeRechazo(() =>
      validarConZod(esquemaCambiarEstadoPedido, {
        id: '1',
        estado: 'EN_PREPARACION',
        forzar: true,
      })
    );
    expect(conCampoExtra.codigo).toBe('BAD_USER_INPUT');
    expect(conCampoExtra.mensaje).toBe(MENSAJE_INPUT_INVALIDO);
  });
});
