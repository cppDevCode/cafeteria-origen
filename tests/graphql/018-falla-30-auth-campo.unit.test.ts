import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import type { EstadoPedido } from '../../src/graphql/generated/types';
import { esquemaFiltroPedidosDeMesa } from '../../src/graphql/resolvers/mesa.resolvers';
import {
  esquemaFiltroPedidos,
  MENSAJE_INPUT_INVALIDO,
} from '../../src/graphql/resolvers/pedido.resolvers';
import {
  LIMITE_LISTADO_DEFECTO,
  MAX_LIMITE_LISTADO,
  MENSAJE_LIMITE_LISTADO,
  MIN_LIMITE_LISTADO,
} from '../../src/graphql/seguridad';
import { inicializarBase } from '../../src/inicializar';
import {
  listarPedidos,
  MENSAJE_ESTADO_PEDIDO_INVALIDO,
} from '../../src/services/pedidos.service';
import type { Mesa, Pedido } from '../../src/tipos';
import { ErrorValidacion } from '../../src/validacion';

const TODOS_LOS_ESTADOS: readonly EstadoPedido[] = [
  'PENDIENTE',
  'EN_PREPARACION',
  'LISTO',
  'ENTREGADO',
  'CANCELADO',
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

describe('018 — Nivel Unitario: Falla #30 (esquemaFiltroPedidosDeMesa y compatibilidad limit 013 + 015)', () => {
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

  it('CA-5: listarPedidos aplica LIMIT parametrizado en orden FIFO cuando limit viene informado y omite LIMIT cuando se omite o es null', async () => {
    const mesa4 = await buscarMesaPorNumero(4);
    const mesa5 = await buscarMesaPorNumero(5);

    // Se inserta primero uno posterior para validar orden FIFO por creado_en ASC e id ASC.
    const pMesa4Tarde = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 4100,
      creadoEnIso: '2033-01-10T10:30:00.000Z',
    });
    const pMesa4Primero = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'pendiente',
      total: 2500,
      creadoEnIso: '2033-01-10T10:00:00.000Z',
    });
    // Dos pedidos con mismo timestamp para verificar desempate determinista por id ASC.
    const pMesa4AbiertoEmpate = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'abierto',
      total: 3200,
      creadoEnIso: '2033-01-10T10:10:00.000Z',
    });
    const pMesa5Empate = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '5',
      mesaId: mesa5.id,
      estado: 'en_preparacion',
      total: 5300,
      creadoEnIso: '2033-01-10T10:10:00.000Z',
    });
    const pMesa4Listo = await insertarPedidoDirecto(pedidosCreados, {
      mesa: '4',
      mesaId: mesa4.id,
      estado: 'listo',
      total: 6400,
      creadoEnIso: '2033-01-10T10:20:00.000Z',
    });

    const espiaQuery = vi.spyOn(db, 'query');

    const top2 = await listarPedidos({ limit: 2 });
    expect(top2).toHaveLength(2);
    expect(top2.map((p) => p.id)).toEqual([pMesa4Primero.id, pMesa4AbiertoEmpate.id]);

    const llamadaTop2 = espiaQuery.mock.calls[0];
    expect(llamadaTop2?.[0]).toMatch(/ORDER BY creado_en ASC, id ASC\s+LIMIT \$1$/);
    expect(llamadaTop2?.[1]).toEqual([2]);

    const mesa4PendTop2 = await listarPedidos({
      mesaId: mesa4.id,
      estado: 'PENDIENTE',
      limit: 2,
    });
    expect(mesa4PendTop2.map((p) => p.id)).toEqual([
      pMesa4Primero.id,
      pMesa4AbiertoEmpate.id,
    ]);
    const llamadaCombinada = espiaQuery.mock.calls[1];
    expect(llamadaCombinada?.[0]).toMatch(/ORDER BY creado_en ASC, id ASC\s+LIMIT \$4$/);
    expect(llamadaCombinada?.[1]).toEqual([mesa4.id, 'pendiente', 'abierto', 2]);

    const mesa4Top1 = await listarPedidos({ mesaId: mesa4.id, limit: 1 });
    expect(mesa4Top1.map((p) => p.id)).toEqual([pMesa4Primero.id]);
    const llamadaMesaTop1 = espiaQuery.mock.calls[2];
    expect(llamadaMesaTop1?.[0]).toMatch(/ORDER BY creado_en ASC, id ASC\s+LIMIT \$2$/);
    expect(llamadaMesaTop1?.[1]).toEqual([mesa4.id, 1]);

    // Cuando limit se omite o es null, no agrega cláusula LIMIT.
    const sinArg = await listarPedidos();
    const objetoVacio = await listarPedidos({});
    const limitNulo = await listarPedidos({ limit: null });
    const mesaLimitNulo = await listarPedidos({ mesaId: mesa4.id, limit: null });

    const ordenEsperadoTodos = [
      pMesa4Primero.id,
      pMesa4AbiertoEmpate.id,
      pMesa5Empate.id,
      pMesa4Listo.id,
      pMesa4Tarde.id,
    ];
    for (const resultado of [sinArg, objetoVacio, limitNulo]) {
      expect(resultado.map((p) => p.id)).toEqual(ordenEsperadoTodos);
    }
    expect(mesaLimitNulo.map((p) => p.id)).toEqual([
      pMesa4Primero.id,
      pMesa4AbiertoEmpate.id,
      pMesa4Listo.id,
      pMesa4Tarde.id,
    ]);

    for (const idx of [3, 4, 5, 6]) {
      const [sqlSinLimit] = espiaQuery.mock.calls[idx] ?? [''];
      expect(sqlSinLimit.toUpperCase()).not.toContain('LIMIT');
    }

    for (const [sql] of espiaQuery.mock.calls) {
      expect(sql).not.toContain('${');
      expect(sql.toUpperCase()).not.toMatch(/\bANY\s*\(/);
    }
  });

  it('CA-5: listarPedidos rechaza limit fuera de 1..100 o decimal con ErrorValidacion sin consultar la base', async () => {
    expect(MIN_LIMITE_LISTADO).toBe(1);
    expect(MAX_LIMITE_LISTADO).toBe(100);
    expect(LIMITE_LISTADO_DEFECTO).toBe(50);
    expect(MENSAJE_LIMITE_LISTADO).toBe(
      'El límite de resultados debe ser un entero entre 1 y 100.'
    );

    const espiaQuery = vi.spyOn(db, 'query');

    const limitesInvalidos = [0, -1, -5, 101, 500, 1.5, 2147483648, Number.NaN];
    for (const limit of limitesInvalidos) {
      await expect(listarPedidos({ limit })).rejects.toThrow(
        new ErrorValidacion(MENSAJE_LIMITE_LISTADO)
      );
    }

    await expect(
      listarPedidos({ mesaId: 1, estado: 'PENDIENTE', limit: 101 })
    ).rejects.toThrow(new ErrorValidacion(MENSAJE_LIMITE_LISTADO));

    expect(espiaQuery).not.toHaveBeenCalled();
  });

  it('CA-5: esquemaFiltroPedidos acepta limit opcional en 1..100 sin inyectar defecto y rechaza valores fuera de rango o campos extra', () => {
    expect(validarConZod(esquemaFiltroPedidos, {})).toEqual({});
    expect(validarConZod(esquemaFiltroPedidos, { mesaId: null, estado: null })).toEqual({
      mesaId: null,
      estado: null,
    });
    expect(
      validarConZod(esquemaFiltroPedidos, { mesaId: null, estado: null, limit: null })
    ).toEqual({
      mesaId: null,
      estado: null,
      limit: null,
    });

    for (const limit of [1, 50, 100]) {
      expect(validarConZod(esquemaFiltroPedidos, { limit })).toEqual({ limit });
    }
    expect(
      validarConZod(esquemaFiltroPedidos, { mesaId: 4, estado: 'PENDIENTE', limit: 25 })
    ).toEqual({
      mesaId: 4,
      estado: 'PENDIENTE',
      limit: 25,
    });

    for (const limitInvalido of [0, -1, -5, 101, 500, 1.5, 2147483648]) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaFiltroPedidos, { limit: limitInvalido })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_LIMITE_LISTADO);
      if (limitInvalido !== 0 && limitInvalido !== 1) {
        expect(error.mensaje).not.toContain(String(limitInvalido));
      }
    }

    const conExtra = errorDeRechazo(() =>
      validarConZod(esquemaFiltroPedidos, { limit: 10, extra: 'no_permitido' })
    );
    expect(conExtra.codigo).toBe('BAD_USER_INPUT');
    expect(conExtra.mensaje).toBe(MENSAJE_INPUT_INVALIDO);
    expect(conExtra.mensaje).not.toContain('extra');
    expect(conExtra.mensaje).not.toContain('no_permitido');
  });

  it('CA-3: esquemaFiltroPedidosDeMesa acepta estado y limit opcionales y rechaza limit fuera de 1..100, estado invalido o claves extra sin reflejar la entrada', () => {
    expect(validarConZod(esquemaFiltroPedidosDeMesa, {})).toEqual({});
    expect(
      validarConZod(esquemaFiltroPedidosDeMesa, { estado: null, limit: null })
    ).toEqual({
      estado: null,
      limit: null,
    });

    for (const estado of TODOS_LOS_ESTADOS) {
      expect(validarConZod(esquemaFiltroPedidosDeMesa, { estado })).toEqual({ estado });
    }
    for (const limit of [1, 50, 100]) {
      expect(validarConZod(esquemaFiltroPedidosDeMesa, { limit })).toEqual({ limit });
    }
    expect(
      validarConZod(esquemaFiltroPedidosDeMesa, { estado: 'EN_PREPARACION', limit: 15 })
    ).toEqual({
      estado: 'EN_PREPARACION',
      limit: 15,
    });

    for (const limitInvalido of [0, -1, -5, 101, 500, 1.5, 2147483648]) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaFiltroPedidosDeMesa, { limit: limitInvalido })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_LIMITE_LISTADO);
      if (limitInvalido !== 0 && limitInvalido !== 1) {
        expect(error.mensaje).not.toContain(String(limitInvalido));
      }
    }

    const estadosInvalidos = [
      '',
      'abierto',
      'pendiente',
      'preparando',
      'INVALIDO',
      '<script>alert(1)</script>',
    ];
    for (const estadoInvalido of estadosInvalidos) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaFiltroPedidosDeMesa, { estado: estadoInvalido })
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_ESTADO_PEDIDO_INVALIDO);
      if (estadoInvalido.length > 0) {
        expect(error.mensaje).not.toContain(estadoInvalido);
      }
    }

    const objetosConClavesExtra: ReadonlyArray<Record<string, unknown>> = [
      { mesaId: 4 },
      { limit: 10, extra: 'secreto_018' },
    ];
    for (const entradaExtra of objetosConClavesExtra) {
      const error = errorDeRechazo(() =>
        validarConZod(esquemaFiltroPedidosDeMesa, entradaExtra)
      );
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_INPUT_INVALIDO);
      expect(error.mensaje).not.toContain('mesaId');
      expect(error.mensaje).not.toContain('extra');
      expect(error.mensaje).not.toContain('secreto_018');
    }
  });
});
