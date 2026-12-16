import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import {
  LIMITE_LISTADO_DEFECTO,
  MENSAJE_LIMITE_COSTO,
  MENSAJE_LIMITE_LISTADO,
  MENSAJE_VARIABLES_INVALIDAS,
} from '../../src/graphql/seguridad';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { inicializarBase } from '../../src/inicializar';
import { listar as listarProductos } from '../../src/services/catalogo.service';
import type { Mesa, Pedido, ProductoConPrecio, Rol, UsuarioSesion } from '../../src/tipos';

const MENSAJE_NO_AUTENTICADO = 'Necesitás iniciar sesión para realizar esta operación.';
const MENSAJE_PROHIBIDO = 'No tenés permisos para realizar esta operación.';

const QUERY_PEDIDO_CON_MESA_PEDIDOS = `
  query PedidoConMesaPedidos($id: ID!, $estado: EstadoPedido, $limit: Int) {
    pedido(id: $id) {
      id
      total
      mesa {
        id
        numero
        pedidos(estado: $estado, limit: $limit) {
          id
          total
        }
      }
    }
  }
`;

const QUERY_PEDIDO_MESA_DETALLE = `
  query PedidoMesaDetalle($id: ID!, $estado: EstadoPedido, $limit: Int) {
    pedido(id: $id) {
      id
      mesa {
        id
        numero
        pedidos(estado: $estado, limit: $limit) {
          id
          estado
          total
        }
      }
    }
  }
`;

const QUERY_PEDIDO_MESA_MINIMO = `
  query PedidoMesaMinimo($id: ID!) {
    pedido(id: $id) {
      mesa {
        pedidos {
          id
        }
      }
    }
  }
`;

const QUERY_PEDIDO_SIN_MESA_PEDIDOS = `
  query PedidoSoloMesa($id: ID!) {
    pedido(id: $id) {
      id
      total
      mesa {
        id
        numero
      }
    }
  }
`;

const MUTACION_CREAR_PEDIDO_CON_MESA_PEDIDOS = `
  mutation CrearPedidoConMesaPedidos($input: NuevoPedidoInput!, $limit: Int) {
    crearPedido(input: $input) {
      id
      total
      mesa {
        id
        numero
        pedidos(limit: $limit) {
          id
          total
        }
      }
    }
  }
`;

const QUERY_PEDIDOS_LIMIT = `
  query ListarPedidosConLimite($mesaId: Int, $estado: EstadoPedido, $limit: Int) {
    pedidos(mesaId: $mesaId, estado: $estado, limit: $limit) {
      id
      estado
      total
      mesa {
        id
        numero
      }
    }
  }
`;

const QUERY_MESA_PEDIDOS_LIMIT_500_LITERAL = `
  query PedidoMesaLimit500Literal($id: ID!) {
    pedido(id: $id) {
      id
      total
      mesa {
        id
        numero
        pedidos(limit: 500) {
          id
          total
        }
      }
    }
  }
`;

const QUERY_MESA_PEDIDOS_LIMIT_100_LIGERA = `
  query PedidoMesaLimit100Ligera($id: ID!) {
    pedido(id: $id) {
      mesa {
        pedidos(limit: 100) {
          id
          estado
          total
        }
      }
    }
  }
`;

const QUERY_MESA_PEDIDOS_SUBARBOL_PESADO = `
  query PedidoMesaSubarbolPesado($id: ID!) {
    pedido(id: $id) {
      mesa {
        pedidos(limit: 100) {
          id
          estado
          total
          creadoEn
          items {
            cantidad
            subtotal
            producto {
              id
              tipo
              nombre
              tamanio
              gramosCafe
              precio
            }
          }
        }
      }
    }
  }
`;

interface PedidoResumido {
  readonly id: string;
  readonly estado?: string;
  readonly total?: number;
}

interface MesaConPedidos {
  readonly id?: string;
  readonly numero?: number;
  readonly pedidos: readonly PedidoResumido[];
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function esPedidoResumido(valor: unknown): valor is PedidoResumido {
  return esObjeto(valor) && typeof valor.id === 'string';
}

function extraerMesaConPedidos(data: unknown): MesaConPedidos {
  if (
    !esObjeto(data) ||
    !esObjeto(data.pedido) ||
    !esObjeto(data.pedido.mesa) ||
    !Array.isArray(data.pedido.mesa.pedidos) ||
    !data.pedido.mesa.pedidos.every(esPedidoResumido)
  ) {
    throw new Error('La respuesta no contiene data.pedido.mesa.pedidos válido.');
  }
  return {
    id: typeof data.pedido.mesa.id === 'string' ? data.pedido.mesa.id : undefined,
    numero: typeof data.pedido.mesa.numero === 'number' ? data.pedido.mesa.numero : undefined,
    pedidos: data.pedido.mesa.pedidos,
  };
}

function extraerListaPedidos(data: unknown): readonly PedidoResumido[] {
  if (!esObjeto(data) || !Array.isArray(data.pedidos) || !data.pedidos.every(esPedidoResumido)) {
    throw new Error('La respuesta no contiene un arreglo válido en data.pedidos.');
  }
  return data.pedidos;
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

async function insertarPedidoDirecto(
  pedidosCreados: number[],
  datos: {
    idExplicito?: number;
    mesa: string | null;
    mesaId: number | null;
    estado: string;
    total: number;
    creadoEnIso: string;
  }
): Promise<Pedido> {
  const consulta =
    datos.idExplicito !== undefined
      ? db.query<Pedido>(
          `INSERT INTO pedidos (id, mesa, mesa_id, cliente, estado, total, creado_en)
           VALUES ($1, $2, $3, NULL, $4, $5, $6::timestamptz)
           RETURNING *`,
          [
            datos.idExplicito,
            datos.mesa,
            datos.mesaId,
            datos.estado,
            datos.total,
            datos.creadoEnIso,
          ]
        )
      : db.query<Pedido>(
          `INSERT INTO pedidos (mesa, mesa_id, cliente, estado, total, creado_en)
           VALUES ($1, $2, NULL, $3, $4, $5::timestamptz)
           RETURNING *`,
          [datos.mesa, datos.mesaId, datos.estado, datos.total, datos.creadoEnIso]
        );

  const { rows } = await consulta;
  const pedido = rows[0];
  pedidosCreados.push(pedido.id);
  return pedido;
}

function isoSecuencial(minutoBaseIso: string, indice: number): string {
  const baseMs = Date.parse(minutoBaseIso);
  return new Date(baseMs + indice * 1000).toISOString();
}

describe('018 — Nivel Resolvers: Falla #30 (autorización por campo en Mesa.pedidos y compatibilidad limit)', () => {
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

  it('CA-1: Mesa.pedidos bloquea anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN devolviendo mesa null sin filtrar otros pedidos aun con limit invalido', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const pedidoPropio = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-02-01T10:00:00.000Z',
    });
    const pedidoAjeno = await insertarPedidoDirecto(pedidosCreados, {
      idExplicito: 91001,
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      total: 87654,
      creadoEnIso: '2033-02-01T10:05:00.000Z',
    });

    const combinaciones: ReadonlyArray<Record<string, unknown>> = [
      { id: String(pedidoPropio.id) },
      { id: String(pedidoPropio.id), limit: 500 },
      { id: String(pedidoPropio.id), limit: 0 },
      { id: String(pedidoPropio.id), limit: -1 },
    ];

    const casosUsuario: ReadonlyArray<{
      usuario: UsuarioSesion | null;
      codigoEsperado: 'UNAUTHENTICATED' | 'FORBIDDEN';
      mensajeEsperado: string;
    }> = [
      {
        usuario: null,
        codigoEsperado: 'UNAUTHENTICATED',
        mensajeEsperado: MENSAJE_NO_AUTENTICADO,
      },
      {
        usuario: usuarioSesion('cliente', 10),
        codigoEsperado: 'FORBIDDEN',
        mensajeEsperado: MENSAJE_PROHIBIDO,
      },
    ];

    for (const variables of combinaciones) {
      for (const caso of casosUsuario) {
        const espiaQuery = vi.spyOn(db, 'query');

        const res = await ejecutar(QUERY_PEDIDO_CON_MESA_PEDIDOS, variables, caso.usuario);

        expect(res.data).toEqual({
          pedido: {
            id: String(pedidoPropio.id),
            total: 2500,
            mesa: null,
          },
        });
        expect(res.errors).toHaveLength(1);
        expect(res.errors?.[0]?.extensions).toEqual({ code: caso.codigoEsperado });
        expect(res.errors?.[0]?.message).toBe(caso.mensajeEsperado);
        expect(res.errors?.[0]?.path).toEqual(['pedido', 'mesa', 'pedidos']);

        const cuerpoSerializado = JSON.stringify(res);
        expect(cuerpoSerializado).not.toContain(String(pedidoAjeno.id));
        expect(cuerpoSerializado).not.toContain(String(pedidoAjeno.total));
        expect(cuerpoSerializado).not.toContain('stacktrace');

        // Solo corren obtenerPedidoPorId y obtenerMesaPorId; Mesa.pedidos no consulta pedidos.
        expect(espiaQuery).toHaveBeenCalledTimes(2);
        const consultasPedidosMesa = espiaQuery.mock.calls.filter(([sql]) =>
          sql.toLowerCase().includes('mesa_id')
        );
        expect(consultasPedidosMesa).toHaveLength(0);

        vi.restoreAllMocks();
      }
    }
  });

  it('CA-1: Mutation.crearPedido seleccionando mesa.pedidos bloquea anonimo y CLIENTE devolviendo mesa null sin filtrar otros pedidos', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const pedidoAjeno = await insertarPedidoDirecto(pedidosCreados, {
      idExplicito: 91002,
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 94321,
      creadoEnIso: '2033-02-02T10:00:00.000Z',
    });

    const casos: ReadonlyArray<{
      usuario: UsuarioSesion | null;
      limit?: number;
      codigoEsperado: 'UNAUTHENTICATED' | 'FORBIDDEN';
      mensajeEsperado: string;
    }> = [
      {
        usuario: null,
        codigoEsperado: 'UNAUTHENTICATED',
        mensajeEsperado: MENSAJE_NO_AUTENTICADO,
      },
      {
        usuario: null,
        limit: 500,
        codigoEsperado: 'UNAUTHENTICATED',
        mensajeEsperado: MENSAJE_NO_AUTENTICADO,
      },
      {
        usuario: usuarioSesion('cliente', 11),
        codigoEsperado: 'FORBIDDEN',
        mensajeEsperado: MENSAJE_PROHIBIDO,
      },
      {
        usuario: usuarioSesion('cliente', 11),
        limit: 500,
        codigoEsperado: 'FORBIDDEN',
        mensajeEsperado: MENSAJE_PROHIBIDO,
      },
    ];

    for (const caso of casos) {
      const espiaQuery = vi.spyOn(db, 'query');
      const variables: Record<string, unknown> = {
        input: {
          mesaId: mesa4.id,
          items: [{ productoId: String(muffin.id), cantidad: 1 }],
        },
        ...(caso.limit !== undefined ? { limit: caso.limit } : {}),
      };

      const res = await ejecutar(
        MUTACION_CREAR_PEDIDO_CON_MESA_PEDIDOS,
        variables,
        caso.usuario
      );

      expect(esObjeto(res.data) && esObjeto(res.data.crearPedido)).toBe(true);
      if (esObjeto(res.data) && esObjeto(res.data.crearPedido)) {
        const pedidoCreadoId = String(res.data.crearPedido.id);
        pedidosCreados.push(Number(pedidoCreadoId));
        expect(res.data.crearPedido).toEqual({
          id: pedidoCreadoId,
          total: muffin.precio,
          mesa: null,
        });
      }

      expect(res.errors).toHaveLength(1);
      expect(res.errors?.[0]?.extensions).toEqual({ code: caso.codigoEsperado });
      expect(res.errors?.[0]?.message).toBe(caso.mensajeEsperado);
      expect(res.errors?.[0]?.path).toEqual(['crearPedido', 'mesa', 'pedidos']);

      const cuerpoSerializado = JSON.stringify(res);
      expect(cuerpoSerializado).not.toContain(String(pedidoAjeno.id));
      expect(cuerpoSerializado).not.toContain(String(pedidoAjeno.total));
      expect(cuerpoSerializado).not.toContain('stacktrace');

      const consultasSelectPedidosMesa = espiaQuery.mock.calls.filter(([sql]) => {
        const normalizado = sql.toLowerCase();
        return normalizado.includes('select') && normalizado.includes('mesa_id');
      });
      expect(consultasSelectPedidosMesa).toHaveLength(0);

      vi.restoreAllMocks();
    }
  });

  it('CA-2: Mesa.pedidos resuelve normalmente en orden FIFO para BARISTA, MOZO y ADMIN excluyendo otras mesas y pedidos REST sin consultas de mas', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);

    const pTarde = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'listo',
      total: 6100,
      creadoEnIso: '2033-02-03T10:20:00.000Z',
    });
    const pPrimero = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-02-03T10:00:00.000Z',
    });
    const pEmpate1 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      total: 3700,
      creadoEnIso: '2033-02-03T10:10:00.000Z',
    });
    const pEmpate2 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'abierto',
      total: 4800,
      creadoEnIso: '2033-02-03T10:10:00.000Z',
    });
    // Excluidos: otra mesa y pedido heredado REST con texto '4' pero mesa_id = NULL.
    const pOtraMesa = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'pendiente',
      total: 7200,
      creadoEnIso: '2033-02-03T09:50:00.000Z',
    });
    const pRestSinMesaId = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      total: 8300,
      creadoEnIso: '2033-02-03T09:55:00.000Z',
    });

    const rolesPermitidos: readonly Rol[] = ['barista', 'mozo', 'admin'];
    for (const rol of rolesPermitidos) {
      const espiaQuery = vi.spyOn(db, 'query');

      const res = await ejecutar(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pEmpate1.id) },
        usuarioSesion(rol, 20)
      );

      expect(res.errors).toBeUndefined();
      const mesa = extraerMesaConPedidos(res.data);
      expect(mesa.id).toBe(String(mesa4.id));
      expect(mesa.numero).toBe(4);
      expect(mesa.pedidos).toEqual([
        { id: String(pPrimero.id), estado: 'PENDIENTE', total: 2500 },
        { id: String(pEmpate1.id), estado: 'EN_PREPARACION', total: 3700 },
        { id: String(pEmpate2.id), estado: 'PENDIENTE', total: 4800 },
        { id: String(pTarde.id), estado: 'LISTO', total: 6100 },
      ]);

      const idsDevueltos = mesa.pedidos.map((p) => p.id);
      expect(idsDevueltos).not.toContain(String(pOtraMesa.id));
      expect(idsDevueltos).not.toContain(String(pRestSinMesaId.id));

      // Exactamente 3 SQL: obtenerPedidoPorId + obtenerMesaPorId + listarPedidos(mesaId).
      expect(espiaQuery).toHaveBeenCalledTimes(3);
      const consultasMesas = espiaQuery.mock.calls.filter(([sql]) =>
        sql.toLowerCase().includes('from mesas')
      );
      expect(consultasMesas).toHaveLength(1);

      const consultasMesaPedidos = espiaQuery.mock.calls.filter(([sql]) =>
        sql.toLowerCase().includes('mesa_id')
      );
      expect(consultasMesaPedidos).toHaveLength(1);
      const [sqlMesaPedidos, paramsMesaPedidos] = consultasMesaPedidos[0];
      expect(sqlMesaPedidos).toContain('$1');
      expect(sqlMesaPedidos).not.toContain('${');
      expect(sqlMesaPedidos.toUpperCase()).not.toMatch(/\bANY\s*\(/);
      expect(sqlMesaPedidos.toUpperCase()).toContain('LIMIT $2');
      expect(paramsMesaPedidos).toEqual([mesa4.id, LIMITE_LISTADO_DEFECTO]);

      vi.restoreAllMocks();

      // Consulta mínima del contrato CA-2: pedido(id) { mesa { pedidos { id } } }.
      const resMinimo = await ejecutar(
        QUERY_PEDIDO_MESA_MINIMO,
        { id: String(pPrimero.id) },
        usuarioSesion(rol, 21)
      );
      expect(resMinimo.errors).toBeUndefined();
      expect(extraerMesaConPedidos(resMinimo.data).pedidos.map((p) => p.id)).toEqual([
        String(pPrimero.id),
        String(pEmpate1.id),
        String(pEmpate2.id),
        String(pTarde.id),
      ]);
    }
  });

  it(
    'CA-3: Mesa.pedidos filtra por estado y limit, aplica tope 50 por defecto y devuelve mesa null con BAD_USER_INPUT ante limit invalido',
    async () => {
      const mesa6 = await buscarMesaPorNumero(6);
      const barista = usuarioSesion('barista', 2);

      const pPendCanon = await insertarPedidoDirecto(pedidosCreados, {
        mesa: '6',
        mesaId: mesa6.id,
        estado: 'pendiente',
        total: 2500,
        creadoEnIso: isoSecuencial('2033-02-04T10:00:00.000Z', 0),
      });
      const pPendRest = await insertarPedidoDirecto(pedidosCreados, {
        mesa: '6',
        mesaId: mesa6.id,
        estado: 'abierto',
        total: 2600,
        creadoEnIso: isoSecuencial('2033-02-04T10:00:00.000Z', 1),
      });
      const pEnPrepCanon = await insertarPedidoDirecto(pedidosCreados, {
        mesa: '6',
        mesaId: mesa6.id,
        estado: 'en_preparacion',
        total: 2700,
        creadoEnIso: isoSecuencial('2033-02-04T10:00:00.000Z', 2),
      });
      const pEnPrepRest = await insertarPedidoDirecto(pedidosCreados, {
        mesa: '6',
        mesaId: mesa6.id,
        estado: 'preparando',
        total: 2800,
        creadoEnIso: isoSecuencial('2033-02-04T10:00:00.000Z', 3),
      });
      const pListo = await insertarPedidoDirecto(pedidosCreados, {
        mesa: '6',
        mesaId: mesa6.id,
        estado: 'listo',
        total: 2900,
        creadoEnIso: isoSecuencial('2033-02-04T10:00:00.000Z', 4),
      });

      const resPendientes = await ejecutar(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pPendCanon.id), estado: 'PENDIENTE' },
        barista
      );
      expect(resPendientes.errors).toBeUndefined();
      expect(extraerMesaConPedidos(resPendientes.data).pedidos.map((p) => p.id)).toEqual([
        String(pPendCanon.id),
        String(pPendRest.id),
      ]);

      const resEnPrep = await ejecutar(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pPendCanon.id), estado: 'EN_PREPARACION' },
        barista
      );
      expect(resEnPrep.errors).toBeUndefined();
      expect(extraerMesaConPedidos(resEnPrep.data).pedidos.map((p) => p.id)).toEqual([
        String(pEnPrepCanon.id),
        String(pEnPrepRest.id),
      ]);

      const resLimit2 = await ejecutar(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pPendCanon.id), limit: 2 },
        barista
      );
      expect(resLimit2.errors).toBeUndefined();
      expect(extraerMesaConPedidos(resLimit2.data).pedidos.map((p) => p.id)).toEqual([
        String(pPendCanon.id),
        String(pPendRest.id),
      ]);

      const resCombinado = await ejecutar(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pPendCanon.id), estado: 'PENDIENTE', limit: 1 },
        barista
      );
      expect(resCombinado.errors).toBeUndefined();
      expect(extraerMesaConPedidos(resCombinado.data).pedidos.map((p) => p.id)).toEqual([
        String(pPendCanon.id),
      ]);

      // Tope por defecto 50: sembramos 47 pedidos extra (total 52 en la mesa 6).
      const idsTodosEnFifo = [
        String(pPendCanon.id),
        String(pPendRest.id),
        String(pEnPrepCanon.id),
        String(pEnPrepRest.id),
        String(pListo.id),
      ];
      for (let i = 5; i < 52; i += 1) {
        const extra = await insertarPedidoDirecto(pedidosCreados, {
          mesa: '6',
          mesaId: mesa6.id,
          estado: 'entregado',
          total: 3000 + i,
          creadoEnIso: isoSecuencial('2033-02-04T10:00:00.000Z', i),
        });
        idsTodosEnFifo.push(String(extra.id));
      }

      for (const varsDefecto of [
        { id: String(pPendCanon.id) },
        { id: String(pPendCanon.id), limit: null },
      ]) {
        const resDefecto = await ejecutar(QUERY_PEDIDO_MESA_DETALLE, varsDefecto, barista);
        expect(resDefecto.errors).toBeUndefined();
        const pedidosDefecto = extraerMesaConPedidos(resDefecto.data).pedidos;
        expect(pedidosDefecto).toHaveLength(LIMITE_LISTADO_DEFECTO);
        expect(pedidosDefecto.map((p) => p.id)).toEqual(
          idsTodosEnFifo.slice(0, LIMITE_LISTADO_DEFECTO)
        );
      }

      const resLimit100 = await ejecutar(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pPendCanon.id), limit: 100 },
        barista
      );
      expect(resLimit100.errors).toBeUndefined();
      expect(extraerMesaConPedidos(resLimit100.data).pedidos).toHaveLength(52);

      // Límites enteros fuera de 1..100: BAD_USER_INPUT, respuesta parcial mesa: null y sin consultar pedidos.
      for (const limitInvalido of [0, -1, -5, 101, 500]) {
        const espiaQuery = vi.spyOn(db, 'query');

        const resInvalido = await ejecutar(
          QUERY_PEDIDO_CON_MESA_PEDIDOS,
          { id: String(pPendCanon.id), limit: limitInvalido },
          barista
        );

        expect(resInvalido.data).toEqual({
          pedido: {
            id: String(pPendCanon.id),
            total: 2500,
            mesa: null,
          },
        });
        expect(resInvalido.errors).toHaveLength(1);
        expect(resInvalido.errors?.[0]?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
        expect(resInvalido.errors?.[0]?.message).toBe(MENSAJE_LIMITE_LISTADO);
        expect(resInvalido.errors?.[0]?.path).toEqual(['pedido', 'mesa', 'pedidos']);
        if (limitInvalido !== 0 && limitInvalido !== 1) {
          expect(resInvalido.errors?.[0]?.message).not.toContain(String(limitInvalido));
        }

        expect(espiaQuery).toHaveBeenCalledTimes(2);
        const consultasPedidosMesa = espiaQuery.mock.calls.filter(([sql]) =>
          sql.toLowerCase().includes('mesa_id')
        );
        expect(consultasPedidosMesa).toHaveLength(0);

        vi.restoreAllMocks();
      }

      // Variable incompatible con Int ($limit: 1.5): rechazo de coerción antes de resolvers.
      const espiaCoercion = vi.spyOn(db, 'query');
      const resDecimal = await ejecutar(
        QUERY_PEDIDO_CON_MESA_PEDIDOS,
        { id: String(pPendCanon.id), limit: 1.5 },
        barista
      );
      expect(resDecimal.data).toBeUndefined();
      expect(resDecimal.errors?.[0]?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
      expect(resDecimal.errors?.[0]?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);
      expect(espiaCoercion).not.toHaveBeenCalled();
    },
    15_000
  );

  it('CA-4: pedido para retirar en barra devuelve mesa null sin ejecutar Mesa.pedidos y consultar mesa sin pedidos no genera consultas extra', async () => {
    const mesa3 = await buscarMesaPorNumero(3);
    const pedidoBarra = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-02-05T10:00:00.000Z',
    });
    const pedidoMesa3 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '3',
      mesaId: mesa3.id,
      estado: 'pendiente',
      total: 5000,
      creadoEnIso: '2033-02-05T10:05:00.000Z',
    });

    const usuariosBarra: ReadonlyArray<UsuarioSesion | null> = [
      null,
      usuarioSesion('cliente', 10),
      usuarioSesion('barista', 2),
      usuarioSesion('mozo', 3),
      usuarioSesion('admin', 1),
    ];

    for (const usuario of usuariosBarra) {
      const espiaQuery = vi.spyOn(db, 'query');

      const resBarra = await ejecutar(
        QUERY_PEDIDO_CON_MESA_PEDIDOS,
        { id: String(pedidoBarra.id) },
        usuario
      );

      expect(resBarra.errors).toBeUndefined();
      expect(resBarra.data).toEqual({
        pedido: {
          id: String(pedidoBarra.id),
          total: 2500,
          mesa: null,
        },
      });
      expect(espiaQuery).toHaveBeenCalledTimes(1);
      expect(espiaQuery.mock.calls[0]?.[0]).toBe('SELECT * FROM pedidos WHERE id = $1');

      vi.restoreAllMocks();
    }

    for (const usuario of [null, usuarioSesion('cliente', 10)] as const) {
      const espiaQuery = vi.spyOn(db, 'query');

      const resSinPedidos = await ejecutar(
        QUERY_PEDIDO_SIN_MESA_PEDIDOS,
        { id: String(pedidoMesa3.id) },
        usuario
      );

      expect(resSinPedidos.errors).toBeUndefined();
      expect(resSinPedidos.data).toEqual({
        pedido: {
          id: String(pedidoMesa3.id),
          total: 5000,
          mesa: {
            id: String(mesa3.id),
            numero: 3,
          },
        },
      });
      expect(espiaQuery).toHaveBeenCalledTimes(2);
      const consultasPedidosMesa = espiaQuery.mock.calls.filter(([sql]) =>
        sql.toLowerCase().includes('mesa_id')
      );
      expect(consultasPedidosMesa).toHaveLength(0);

      vi.restoreAllMocks();
    }
  });

  it(
    'CA-5: Query.pedidos aplica limit valido, usa tope por defecto 50, rechaza limit invalido con BAD_USER_INPUT y prioriza exigirRol sobre Zod',
    async () => {
      // Precedencia exigirRol -> Zod sin consultar la base.
      const espiaAuth = vi.spyOn(db, 'query');
      for (const limit of [500, 0, -1]) {
        const resAnon = await ejecutar(QUERY_PEDIDOS_LIMIT, { limit }, null);
        expect(resAnon.errors?.[0]?.extensions).toEqual({ code: 'UNAUTHENTICATED' });
        expect(resAnon.errors?.[0]?.message).toBe(MENSAJE_NO_AUTENTICADO);
        expect(resAnon.errors?.[0]?.path).toEqual(['pedidos']);

        const resCliente = await ejecutar(
          QUERY_PEDIDOS_LIMIT,
          { limit },
          usuarioSesion('cliente', 10)
        );
        expect(resCliente.errors?.[0]?.extensions).toEqual({ code: 'FORBIDDEN' });
        expect(resCliente.errors?.[0]?.message).toBe(MENSAJE_PROHIBIDO);
        expect(resCliente.errors?.[0]?.path).toEqual(['pedidos']);
      }
      expect(espiaAuth).not.toHaveBeenCalled();
      vi.restoreAllMocks();

      // Sembramos 52 pedidos (50 en mesa 7 + 2 en mesa 8) en orden FIFO determinista.
      const mesa7 = await buscarMesaPorNumero(7);
      const mesa8 = await buscarMesaPorNumero(8);
      const idsFifo: string[] = [];

      for (let i = 0; i < 52; i += 1) {
        const esMesa8 = i >= 50;
        const pedido = await insertarPedidoDirecto(pedidosCreados, {
          mesa: esMesa8 ? '8' : '7',
          mesaId: esMesa8 ? mesa8.id : mesa7.id,
          estado: i % 2 === 0 ? 'pendiente' : 'listo',
          total: 2500 + i,
          creadoEnIso: isoSecuencial('2033-02-06T10:00:00.000Z', i),
        });
        idsFifo.push(String(pedido.id));
      }

      for (const rol of ['barista', 'mozo', 'admin'] as const) {
        const resTop3 = await ejecutar(QUERY_PEDIDOS_LIMIT, { limit: 3 }, usuarioSesion(rol, 30));
        expect(resTop3.errors).toBeUndefined();
        expect(extraerListaPedidos(resTop3.data).map((p) => p.id)).toEqual(idsFifo.slice(0, 3));
      }

      const barista = usuarioSesion('barista', 2);

      const resCombinado = await ejecutar(
        QUERY_PEDIDOS_LIMIT,
        { mesaId: mesa7.id, estado: 'PENDIENTE', limit: 2 },
        barista
      );
      expect(resCombinado.errors).toBeUndefined();
      expect(extraerListaPedidos(resCombinado.data).map((p) => p.id)).toEqual([
        idsFifo[0],
        idsFifo[2],
      ]);

      for (const varsDefecto of [{}, { limit: null }]) {
        const resDefecto = await ejecutar(QUERY_PEDIDOS_LIMIT, varsDefecto, barista);
        expect(resDefecto.errors).toBeUndefined();
        const lista = extraerListaPedidos(resDefecto.data);
        expect(lista).toHaveLength(LIMITE_LISTADO_DEFECTO);
        expect(lista.map((p) => p.id)).toEqual(idsFifo.slice(0, LIMITE_LISTADO_DEFECTO));
      }

      const resTodos = await ejecutar(QUERY_PEDIDOS_LIMIT, { limit: 100 }, barista);
      expect(resTodos.errors).toBeUndefined();
      expect(extraerListaPedidos(resTodos.data)).toHaveLength(52);

      // Límites inválidos para rol autorizado: BAD_USER_INPUT sin tocar la base.
      const espiaInvalidos = vi.spyOn(db, 'query');
      for (const limitInvalido of [0, -1, 101, 500]) {
        const resInvalido = await ejecutar(QUERY_PEDIDOS_LIMIT, { limit: limitInvalido }, barista);
        expect(resInvalido.errors?.[0]?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
        expect(resInvalido.errors?.[0]?.message).toBe(MENSAJE_LIMITE_LISTADO);
        expect(resInvalido.errors?.[0]?.path).toEqual(['pedidos']);
        if (limitInvalido !== 0 && limitInvalido !== 1) {
          expect(resInvalido.errors?.[0]?.message).not.toContain(String(limitInvalido));
        }
      }

      const resDecimal = await ejecutar(QUERY_PEDIDOS_LIMIT, { limit: 1.5 }, barista);
      expect(resDecimal.data).toBeUndefined();
      expect(resDecimal.errors?.[0]?.extensions).toEqual({ code: 'BAD_USER_INPUT' });
      expect(resDecimal.errors?.[0]?.message).toBe(MENSAJE_VARIABLES_INVALIDAS);

      expect(espiaInvalidos).not.toHaveBeenCalled();
    },
    15_000
  );

  it('CA-6: limiteDeCosto permite consultas validas sobre Mesa.pedidos y rechaza Mesa.pedidos con limit 100 y subarbol pesado con TOO_MANY_REQUESTS', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const pedido = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-02-07T10:00:00.000Z',
    });
    const barista = usuarioSesion('barista', 2);

    // Consultas dentro del presupuesto (costos 33, 19, 33 y 69 <= 1000) llegan a resolvers.
    const resParcialAnon = await ejecutar(
      QUERY_PEDIDO_CON_MESA_PEDIDOS,
      { id: String(pedido.id) },
      null
    );
    expect(resParcialAnon.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const resMinimoBarista = await ejecutar(
      QUERY_PEDIDO_MESA_MINIMO,
      { id: String(pedido.id) },
      barista
    );
    expect(resMinimoBarista.errors).toBeUndefined();

    const resLimit500Anon = await ejecutar(
      QUERY_MESA_PEDIDOS_LIMIT_500_LITERAL,
      { id: String(pedido.id) },
      null
    );
    expect(resLimit500Anon.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');

    const resLimit500Barista = await ejecutar(
      QUERY_MESA_PEDIDOS_LIMIT_500_LITERAL,
      { id: String(pedido.id) },
      barista
    );
    expect(resLimit500Barista.errors?.[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(resLimit500Barista.errors?.[0]?.message).toBe(MENSAJE_LIMITE_LISTADO);

    const resLimit100Ligera = await ejecutar(
      QUERY_MESA_PEDIDOS_LIMIT_100_LIGERA,
      { id: String(pedido.id) },
      barista
    );
    expect(resLimit100Ligera.errors).toBeUndefined();
    expect(extraerMesaConPedidos(resLimit100Ligera.data).pedidos.map((p) => p.id)).toEqual([
      String(pedido.id),
    ]);

    // Consulta pesada (profundidad 6, 0 alias, costo 1189 > 1000): rechazo AST previo sin tocar la base.
    const espiaQuery = vi.spyOn(db, 'query');

    for (const usuario of [null, barista] as const) {
      const resPesada = await ejecutar(
        QUERY_MESA_PEDIDOS_SUBARBOL_PESADO,
        { id: String(pedido.id) },
        usuario
      );
      expect(resPesada.data).toBeUndefined();
      expect(resPesada.errors?.[0]?.extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
      expect(resPesada.errors?.[0]?.message).toBe(MENSAJE_LIMITE_COSTO);
      const texto = JSON.stringify(resPesada);
      expect(texto).not.toContain('codigoSeguridad');
      expect(texto).not.toContain('stacktrace');
    }

    expect(espiaQuery).not.toHaveBeenCalled();
  });
});
