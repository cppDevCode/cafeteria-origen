import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { reiniciarRateLimitLogin } from '../../src/graphql/rate-limit';
import {
  LIMITE_LISTADO_DEFECTO,
  MENSAJE_LIMITE_COSTO,
  MENSAJE_LIMITE_LISTADO,
  MENSAJE_VARIABLES_INVALIDAS,
} from '../../src/graphql/seguridad';
import { inicializarBase, USUARIOS_INICIALES } from '../../src/inicializar';
import { sesiones } from '../../src/middleware/sesion';
import { listar as listarProductos } from '../../src/services/catalogo.service';
import type { Mesa, Pedido, ProductoConPrecio, Rol } from '../../src/tipos';

const MENSAJE_NO_AUTENTICADO = 'Necesitás iniciar sesión para realizar esta operación.';
const MENSAJE_PROHIBIDO = 'No tenés permisos para realizar esta operación.';

const MUTACION_LOGIN = `
  mutation LoginHttp018($usuario: String!, $contrasena: String!) {
    login(usuario: $usuario, contrasena: $contrasena) {
      id
      usuario
      rol
    }
  }
`;

const QUERY_PEDIDO_CON_MESA_PEDIDOS = `
  query PedidoConMesaPedidosHttp($id: ID!, $estado: EstadoPedido, $limit: Int) {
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
  query PedidoMesaDetalleHttp($id: ID!, $estado: EstadoPedido, $limit: Int) {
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

const MUTACION_CREAR_PEDIDO_CON_MESA_PEDIDOS = `
  mutation CrearPedidoConMesaPedidosHttp($input: NuevoPedidoInput!, $limit: Int) {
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
  query ListarPedidosConLimiteHttp($mesaId: Int, $estado: EstadoPedido, $limit: Int) {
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

const QUERY_MESA_PEDIDOS_LIMIT_100_LIGERA = `
  query PedidoMesaLimit100LigeraHttp($id: ID!) {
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
  query PedidoMesaSubarbolPesadoHttp($id: ID!) {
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

describe('018 — Nivel Integración HTTP: Falla #30 (POST /graphql Mesa.pedidos y Query.pedidos con cookie sid)', () => {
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

  it('CA-1: POST /graphql pedido con mesa.pedidos bloquea anonimo con UNAUTHENTICATED y CLIENTE con FORBIDDEN devolviendo mesa null sin filtrar pedidos ajenos', async () => {
    const muffin = await buscarProducto('Muffin de chocolate');
    const mesa4 = await buscarMesaPorNumero(4);
    const pedidoPropio = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-03-01T10:00:00.000Z',
    });
    const pedidoAjeno = await insertarPedidoDirecto(pedidosCreados, {
      idExplicito: 92001,
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      total: 88776,
      creadoEnIso: '2033-03-01T10:05:00.000Z',
    });

    const casosAuth: ReadonlyArray<{
      sid?: string;
      codigoEsperado: 'UNAUTHENTICATED' | 'FORBIDDEN';
      mensajeEsperado: string;
    }> = [
      {
        codigoEsperado: 'UNAUTHENTICATED',
        mensajeEsperado: MENSAJE_NO_AUTENTICADO,
      },
      {
        sid: sidDe('cliente'),
        codigoEsperado: 'FORBIDDEN',
        mensajeEsperado: MENSAJE_PROHIBIDO,
      },
    ];

    for (const variables of [
      { id: String(pedidoPropio.id) },
      { id: String(pedidoPropio.id), limit: 500 },
    ]) {
      for (const caso of casosAuth) {
        const res = await enviarPost(QUERY_PEDIDO_CON_MESA_PEDIDOS, variables, caso.sid);

        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({
          pedido: {
            id: String(pedidoPropio.id),
            total: 2500,
            mesa: null,
          },
        });
        expect(res.body.errors).toHaveLength(1);
        expect(res.body.errors[0].extensions).toEqual({ code: caso.codigoEsperado });
        expect(res.body.errors[0].message).toBe(caso.mensajeEsperado);
        expect(res.body.errors[0].path).toEqual(['pedido', 'mesa', 'pedidos']);

        const cuerpoTexto = JSON.stringify(res.body);
        expect(cuerpoTexto).not.toContain(String(pedidoAjeno.id));
        expect(cuerpoTexto).not.toContain(String(pedidoAjeno.total));
        expect(cuerpoTexto).not.toContain('stacktrace');
      }
    }

    // Segunda puerta pública: Mutation.crearPedido seleccionando mesa.pedidos.
    for (const caso of casosAuth) {
      const resCrear = await enviarPost(
        MUTACION_CREAR_PEDIDO_CON_MESA_PEDIDOS,
        {
          input: {
            mesaId: mesa4.id,
            items: [{ productoId: String(muffin.id), cantidad: 1 }],
          },
        },
        caso.sid
      );

      expect(resCrear.status).toBe(200);
      const idCreado = String(resCrear.body.data?.crearPedido?.id ?? '');
      if (idCreado) {
        pedidosCreados.push(Number(idCreado));
      }
      expect(resCrear.body.data).toEqual({
        crearPedido: {
          id: idCreado,
          total: muffin.precio,
          mesa: null,
        },
      });
      expect(resCrear.body.errors).toHaveLength(1);
      expect(resCrear.body.errors[0].extensions).toEqual({ code: caso.codigoEsperado });
      expect(resCrear.body.errors[0].message).toBe(caso.mensajeEsperado);
      expect(resCrear.body.errors[0].path).toEqual(['crearPedido', 'mesa', 'pedidos']);

      const cuerpoCrear = JSON.stringify(resCrear.body);
      expect(cuerpoCrear).not.toContain(String(pedidoAjeno.id));
      expect(cuerpoCrear).not.toContain(String(pedidoAjeno.total));
      expect(cuerpoCrear).not.toContain('stacktrace');
    }
  });

  it('CA-2: POST /graphql pedido con mesa.pedidos resuelve en orden FIFO con HTTP 200 para BARISTA, MOZO y ADMIN', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);

    const pTarde = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'listo',
      total: 6100,
      creadoEnIso: '2033-03-02T10:20:00.000Z',
    });
    const pPrimero = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-03-02T10:00:00.000Z',
    });
    const pEmpate1 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'en_preparacion',
      total: 3700,
      creadoEnIso: '2033-03-02T10:10:00.000Z',
    });
    const pEmpate2 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'abierto',
      total: 4800,
      creadoEnIso: '2033-03-02T10:10:00.000Z',
    });
    const pOtraMesa = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'pendiente',
      total: 7200,
      creadoEnIso: '2033-03-02T09:50:00.000Z',
    });
    const pRestSinMesaId = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: null,
      estado: 'abierto',
      total: 8300,
      creadoEnIso: '2033-03-02T09:55:00.000Z',
    });

    for (const rol of ['barista', 'mozo', 'admin'] as const) {
      const espiaQuery = vi.spyOn(db, 'query');

      const res = await enviarPost(
        QUERY_PEDIDO_MESA_DETALLE,
        { id: String(pEmpate1.id) },
        sidDe(rol)
      );

      expect(res.status).toBe(200);
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data).toEqual({
        pedido: {
          id: String(pEmpate1.id),
          mesa: {
            id: String(mesa4.id),
            numero: 4,
            pedidos: [
              { id: String(pPrimero.id), estado: 'PENDIENTE', total: 2500 },
              { id: String(pEmpate1.id), estado: 'EN_PREPARACION', total: 3700 },
              { id: String(pEmpate2.id), estado: 'PENDIENTE', total: 4800 },
              { id: String(pTarde.id), estado: 'LISTO', total: 6100 },
            ],
          },
        },
      });

      const cuerpo = JSON.stringify(res.body);
      expect(cuerpo).not.toContain(`"id":"${pOtraMesa.id}"`);
      expect(cuerpo).not.toContain(`"id":"${pRestSinMesaId.id}"`);

      expect(espiaQuery).toHaveBeenCalledTimes(3);
      const consultasMesaPedidos = espiaQuery.mock.calls.filter(([sql]) =>
        sql.toLowerCase().includes('mesa_id')
      );
      expect(consultasMesaPedidos).toHaveLength(1);
      expect(consultasMesaPedidos[0]?.[1]).toEqual([mesa4.id, LIMITE_LISTADO_DEFECTO]);

      vi.restoreAllMocks();
    }
  });

  it('CA-3: POST /graphql mesa.pedidos aplica estado y limit y devuelve mesa null con BAD_USER_INPUT ante limit fuera de rango o decimal', async () => {
    const mesa6 = await buscarMesaPorNumero(6);
    const sidBarista = sidDe('barista');

    const pPendCanon = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '6',
      mesaId: mesa6.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-03-03T10:00:00.000Z',
    });
    const pPendRest = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '6',
      mesaId: mesa6.id,
      estado: 'abierto',
      total: 2600,
      creadoEnIso: '2033-03-03T10:01:00.000Z',
    });
    const pEnPrepCanon = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '6',
      mesaId: mesa6.id,
      estado: 'en_preparacion',
      total: 2700,
      creadoEnIso: '2033-03-03T10:02:00.000Z',
    });
    const pEnPrepRest = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '6',
      mesaId: mesa6.id,
      estado: 'preparando',
      total: 2800,
      creadoEnIso: '2033-03-03T10:03:00.000Z',
    });
    await insertarPedidoDirecto(pedidosCreados, {
      mesa: '6',
      mesaId: mesa6.id,
      estado: 'listo',
      total: 2900,
      creadoEnIso: '2033-03-03T10:04:00.000Z',
    });

    const resPend = await enviarPost(
      QUERY_PEDIDO_MESA_DETALLE,
      { id: String(pPendCanon.id), estado: 'PENDIENTE' },
      sidBarista
    );
    expect(resPend.status).toBe(200);
    expect(resPend.body.errors).toBeUndefined();
    expect(resPend.body.data.pedido.mesa.pedidos).toEqual([
      { id: String(pPendCanon.id), estado: 'PENDIENTE', total: 2500 },
      { id: String(pPendRest.id), estado: 'PENDIENTE', total: 2600 },
    ]);

    const resEnPrep = await enviarPost(
      QUERY_PEDIDO_MESA_DETALLE,
      { id: String(pPendCanon.id), estado: 'EN_PREPARACION' },
      sidBarista
    );
    expect(resEnPrep.status).toBe(200);
    expect(resEnPrep.body.errors).toBeUndefined();
    expect(resEnPrep.body.data.pedido.mesa.pedidos).toEqual([
      { id: String(pEnPrepCanon.id), estado: 'EN_PREPARACION', total: 2700 },
      { id: String(pEnPrepRest.id), estado: 'EN_PREPARACION', total: 2800 },
    ]);

    const resLimit2 = await enviarPost(
      QUERY_PEDIDO_MESA_DETALLE,
      { id: String(pPendCanon.id), limit: 2 },
      sidBarista
    );
    expect(resLimit2.status).toBe(200);
    expect(resLimit2.body.errors).toBeUndefined();
    expect(resLimit2.body.data.pedido.mesa.pedidos).toHaveLength(2);
    expect(resLimit2.body.data.pedido.mesa.pedidos[0].id).toBe(String(pPendCanon.id));
    expect(resLimit2.body.data.pedido.mesa.pedidos[1].id).toBe(String(pPendRest.id));

    const resCombinado = await enviarPost(
      QUERY_PEDIDO_MESA_DETALLE,
      { id: String(pPendCanon.id), estado: 'PENDIENTE', limit: 1 },
      sidBarista
    );
    expect(resCombinado.status).toBe(200);
    expect(resCombinado.body.errors).toBeUndefined();
    expect(resCombinado.body.data.pedido.mesa.pedidos).toEqual([
      { id: String(pPendCanon.id), estado: 'PENDIENTE', total: 2500 },
    ]);

    for (const limitInvalido of [0, -1, 101, 500]) {
      const espiaQuery = vi.spyOn(db, 'query');

      const resInvalido = await enviarPost(
        QUERY_PEDIDO_CON_MESA_PEDIDOS,
        { id: String(pPendCanon.id), limit: limitInvalido },
        sidBarista
      );

      expect(resInvalido.status).toBe(200);
      expect(resInvalido.body.data).toEqual({
        pedido: {
          id: String(pPendCanon.id),
          total: 2500,
          mesa: null,
        },
      });
      expect(resInvalido.body.errors).toHaveLength(1);
      expect(resInvalido.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
      expect(resInvalido.body.errors[0].message).toBe(MENSAJE_LIMITE_LISTADO);
      expect(resInvalido.body.errors[0].path).toEqual(['pedido', 'mesa', 'pedidos']);
      if (limitInvalido !== 0 && limitInvalido !== 1) {
        expect(resInvalido.body.errors[0].message).not.toContain(String(limitInvalido));
      }

      expect(espiaQuery).toHaveBeenCalledTimes(2);
      const consultasPedidosMesa = espiaQuery.mock.calls.filter(([sql]) =>
        sql.toLowerCase().includes('mesa_id')
      );
      expect(consultasPedidosMesa).toHaveLength(0);

      vi.restoreAllMocks();
    }

    const espiaDecimal = vi.spyOn(db, 'query');
    const resDecimal = await enviarPost(
      QUERY_PEDIDO_CON_MESA_PEDIDOS,
      { id: String(pPendCanon.id), limit: 1.5 },
      sidBarista
    );
    expect([200, 400]).toContain(resDecimal.status);
    expect(resDecimal.body.data).toBeUndefined();
    expect(resDecimal.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(resDecimal.body.errors[0].message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(JSON.stringify(resDecimal.body.errors)).not.toContain('1.5');
    expect(espiaDecimal).not.toHaveBeenCalled();
  });

  it('CA-4: POST /graphql pedido de barra con mesa.pedidos devuelve mesa null sin errores ni ejecucion de Mesa.pedidos', async () => {
    const pedidoBarra = await insertarPedidoDirecto(pedidosCreados, {
      mesa: null,
      mesaId: null,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-03-04T10:00:00.000Z',
    });

    const sesionesPrueba: ReadonlyArray<string | undefined> = [
      undefined,
      sidDe('cliente'),
      sidDe('barista'),
      sidDe('mozo'),
      sidDe('admin'),
    ];

    for (const sid of sesionesPrueba) {
      const espiaQuery = vi.spyOn(db, 'query');

      const res = await enviarPost(
        QUERY_PEDIDO_CON_MESA_PEDIDOS,
        { id: String(pedidoBarra.id) },
        sid
      );

      expect(res.status).toBe(200);
      expect(res.body.errors).toBeUndefined();
      expect(res.body.data).toEqual({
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
  });

  it('CA-5: POST /graphql Query.pedidos aplica limit valido y rechaza limit fuera de rango con BAD_USER_INPUT tras validar rol', async () => {
    const espiaAuth = vi.spyOn(db, 'query');

    const resAnon = await enviarPost(QUERY_PEDIDOS_LIMIT, { limit: 500 });
    expect(resAnon.body.errors[0].extensions).toEqual({ code: 'UNAUTHENTICATED' });
    expect(resAnon.body.errors[0].message).toBe(MENSAJE_NO_AUTENTICADO);
    expect(resAnon.body.errors[0].path).toEqual(['pedidos']);

    const resCliente = await enviarPost(QUERY_PEDIDOS_LIMIT, { limit: 500 }, sidDe('cliente'));
    expect(resCliente.body.errors[0].extensions).toEqual({ code: 'FORBIDDEN' });
    expect(resCliente.body.errors[0].message).toBe(MENSAJE_PROHIBIDO);
    expect(resCliente.body.errors[0].path).toEqual(['pedidos']);

    expect(espiaAuth).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    const mesa7 = await buscarMesaPorNumero(7);
    const mesa8 = await buscarMesaPorNumero(8);

    const p1 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '7',
      mesaId: mesa7.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-03-05T10:00:00.000Z',
    });
    const p2 = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '7',
      mesaId: mesa7.id,
      estado: 'pendiente',
      total: 3500,
      creadoEnIso: '2033-03-05T10:01:00.000Z',
    });
    await insertarPedidoDirecto(pedidosCreados, {
      mesa: '8',
      mesaId: mesa8.id,
      estado: 'listo',
      total: 4500,
      creadoEnIso: '2033-03-05T10:02:00.000Z',
    });

    for (const rol of ['barista', 'mozo', 'admin'] as const) {
      const resLimit2 = await enviarPost(QUERY_PEDIDOS_LIMIT, { limit: 2 }, sidDe(rol));
      expect(resLimit2.status).toBe(200);
      expect(resLimit2.body.errors).toBeUndefined();
      expect(resLimit2.body.data.pedidos).toHaveLength(2);
      expect(resLimit2.body.data.pedidos[0].id).toBe(String(p1.id));
      expect(resLimit2.body.data.pedidos[1].id).toBe(String(p2.id));
    }

    const sidBarista = sidDe('barista');
    const resCombinado = await enviarPost(
      QUERY_PEDIDOS_LIMIT,
      { mesaId: mesa7.id, estado: 'PENDIENTE', limit: 1 },
      sidBarista
    );
    expect(resCombinado.status).toBe(200);
    expect(resCombinado.body.errors).toBeUndefined();
    expect(resCombinado.body.data.pedidos).toEqual([
      {
        id: String(p1.id),
        estado: 'PENDIENTE',
        total: 2500,
        mesa: { id: String(mesa7.id), numero: 7 },
      },
    ]);

    const espiaInvalidos = vi.spyOn(db, 'query');
    for (const limitInvalido of [0, -1, 101, 500]) {
      const resInvalido = await enviarPost(
        QUERY_PEDIDOS_LIMIT,
        { limit: limitInvalido },
        sidBarista
      );
      expect(resInvalido.status).toBe(200);
      expect(resInvalido.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
      expect(resInvalido.body.errors[0].message).toBe(MENSAJE_LIMITE_LISTADO);
      expect(resInvalido.body.errors[0].path).toEqual(['pedidos']);
      if (limitInvalido !== 0 && limitInvalido !== 1) {
        expect(resInvalido.body.errors[0].message).not.toContain(String(limitInvalido));
      }
    }

    const resDecimal = await enviarPost(QUERY_PEDIDOS_LIMIT, { limit: 1.5 }, sidBarista);
    expect([200, 400]).toContain(resDecimal.status);
    expect(resDecimal.body.data).toBeUndefined();
    expect(resDecimal.body.errors[0].extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(resDecimal.body.errors[0].message).toBe(MENSAJE_VARIABLES_INVALIDAS);
    expect(JSON.stringify(resDecimal.body.errors)).not.toContain('1.5');

    expect(espiaInvalidos).not.toHaveBeenCalled();
  });

  it('CA-6: POST /graphql rechaza Mesa.pedidos con limit 100 y subarbol pesado con TOO_MANY_REQUESTS sin tocar la base', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const pedido = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-03-06T10:00:00.000Z',
    });

    const espiaQuery = vi.spyOn(db, 'query');

    for (const sid of [undefined, sidDe('barista')] as const) {
      const resPesada = await enviarPost(
        QUERY_MESA_PEDIDOS_SUBARBOL_PESADO,
        { id: String(pedido.id) },
        sid
      );

      expect(resPesada.body.data).toBeUndefined();
      expect(resPesada.body.errors[0].extensions).toEqual({ code: 'TOO_MANY_REQUESTS' });
      expect(resPesada.body.errors[0].message).toBe(MENSAJE_LIMITE_COSTO);
      const cuerpo = JSON.stringify(resPesada.body);
      expect(cuerpo).not.toContain('codigoSeguridad');
      expect(cuerpo).not.toContain('stacktrace');
    }

    expect(espiaQuery).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    // Una consulta sobre Mesa.pedidos(limit: 100) dentro del presupuesto (costo 69) sí llega al resolver.
    const resLigera = await enviarPost(
      QUERY_MESA_PEDIDOS_LIMIT_100_LIGERA,
      { id: String(pedido.id) },
      sidDe('barista')
    );
    expect(resLigera.status).toBe(200);
    expect(resLigera.body.errors).toBeUndefined();
    expect(resLigera.body.data).toEqual({
      pedido: {
        mesa: {
          pedidos: [{ id: String(pedido.id), estado: 'PENDIENTE', total: 2500 }],
        },
      },
    });
  });
});
