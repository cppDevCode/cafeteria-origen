import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const spawnSimulado = vi.hoisted(() =>
  vi.fn<(command: string, args?: readonly string[], options?: SpawnOptions) => ChildProcess>()
);

vi.mock('node:child_process', () => ({
  spawn: spawnSimulado,
}));

import * as db from '../../src/db';
import type { ContextoGraphQL } from '../../src/graphql/contexto';
import { crearLoaders } from '../../src/graphql/loaders';
import { crearServidorApollo } from '../../src/graphql/servidor';
import type { Rol, TipoProducto, UsuarioSesion, Variedad } from '../../src/tipos';

const QUERY_USUARIOS = `
  query ListarUsuarios {
    usuarios {
      id
      usuario
      rol
    }
  }
`;

const QUERY_REPORTE_POR_ORIGEN = `
  query ReportePorOrigen($desde: String, $hasta: String) {
    reportePorOrigen(desde: $desde, hasta: $hasta) {
      origen
      unidades
      facturado
    }
  }
`;

const MUTACION_CAMBIAR_ROL = `
  mutation CambiarRol($usuarioId: ID!, $rol: Rol!) {
    cambiarRol(usuarioId: $usuarioId, rol: $rol) {
      id
      usuario
      rol
    }
  }
`;

const MUTACION_PROBAR_CONEXION = `
  mutation ProbarConexion($host: String!) {
    probarConexion(host: $host)
  }
`;

interface ProcesoSimulado extends EventEmitter {
  kill: ReturnType<typeof vi.fn>;
}

interface UsuarioGraphQL {
  id: string;
  usuario: string;
  rol: 'ADMIN' | 'BARISTA' | 'MOZO' | 'CLIENTE';
}

interface ReporteOrigenGraphQL {
  origen: string;
  unidades: number;
  facturado: number;
}

interface RegistroLimpiezaDb {
  usuarioIds: number[];
  productoIds: number[];
  pedidoIds: number[];
}

function crearProcesoSimulado(): ProcesoSimulado {
  const emisor = new EventEmitter();
  const kill = vi.fn(() => true);
  return Object.assign(emisor, { kill });
}

function construirContexto(usuario: ContextoGraphQL['usuario'] = null): ContextoGraphQL {
  return {
    usuario,
    loaders: crearLoaders(),
  };
}

function usuarioSesion(rol: Rol, id = 1, username = `usuario_${rol}`): UsuarioSesion {
  return {
    id,
    username,
    rol,
    nombre: `Usuario ${rol}`,
  };
}

function esUsuarioGraphQL(valor: unknown): valor is UsuarioGraphQL {
  if (typeof valor !== 'object' || valor === null) return false;
  const reg = valor as Record<string, unknown>;
  return (
    typeof reg.id === 'string' &&
    typeof reg.usuario === 'string' &&
    (reg.rol === 'ADMIN' || reg.rol === 'BARISTA' || reg.rol === 'MOZO' || reg.rol === 'CLIENTE')
  );
}

function esReporteOrigenGraphQL(valor: unknown): valor is ReporteOrigenGraphQL {
  if (typeof valor !== 'object' || valor === null) return false;
  const reg = valor as Record<string, unknown>;
  return (
    typeof reg.origen === 'string' &&
    typeof reg.unidades === 'number' &&
    typeof reg.facturado === 'number'
  );
}

async function insertarUsuarioPrueba(
  registro: RegistroLimpiezaDb,
  rol: Rol,
  nombre = 'Usuario Prueba 017'
): Promise<{ id: number; username: string; passwordHash: string; nombre: string }> {
  const username = `test_017_res_${crypto.randomUUID().slice(0, 12)}`;
  const passwordHash = await bcrypt.hash('Clave_Prueba_017!', 12);
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO usuarios (username, password, rol, nombre)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [username, passwordHash, rol, nombre]
  );
  const id = rows[0].id;
  registro.usuarioIds.push(id);
  return { id, username, passwordHash, nombre };
}

async function insertarProductoPrueba(
  registro: RegistroLimpiezaDb,
  datos: {
    tipo: TipoProducto;
    variedad: Variedad | string | null;
    precioBase: number;
  }
): Promise<number> {
  const nombre = `test_017_res_${crypto.randomUUID()}`;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [nombre, datos.tipo, datos.variedad, 'Mediano', 18, datos.precioBase, 0, 'Producto prueba 017']
  );
  const id = rows[0].id;
  registro.productoIds.push(id);
  return id;
}

async function insertarPedidoConItem(
  registro: RegistroLimpiezaDb,
  datos: {
    productoId: number;
    cantidad: number;
    precioUnitario: number;
    estado: string;
    creadoEnIso: string;
  }
): Promise<number> {
  const total = datos.cantidad * datos.precioUnitario;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO pedidos (mesa, cliente, estado, total, creado_en)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     RETURNING id`,
    ['99', '__test_017_res__', datos.estado, total, datos.creadoEnIso]
  );
  const pedidoId = rows[0].id;
  registro.pedidoIds.push(pedidoId);

  await db.query(
    `INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario)
     VALUES ($1, $2, $3, $4)`,
    [pedidoId, datos.productoId, datos.cantidad, datos.precioUnitario]
  );

  return pedidoId;
}

async function limpiarRegistrosDb(registro: RegistroLimpiezaDb): Promise<void> {
  if (registro.pedidoIds.length > 0) {
    await db.query('DELETE FROM pedido_items WHERE pedido_id = ANY($1::int[])', [
      registro.pedidoIds,
    ]);
    await db.query('DELETE FROM pedidos WHERE id = ANY($1::int[])', [registro.pedidoIds]);
    registro.pedidoIds.length = 0;
  }
  if (registro.productoIds.length > 0) {
    await db.query('DELETE FROM productos WHERE id = ANY($1::int[])', [registro.productoIds]);
    registro.productoIds.length = 0;
  }
  if (registro.usuarioIds.length > 0) {
    await db.query('DELETE FROM usuarios WHERE id = ANY($1::int[])', [registro.usuarioIds]);
    registro.usuarioIds.length = 0;
  }
}

describe('017 — Nivel Resolvers: Query.usuarios, Query.reportePorOrigen, Mutation.cambiarRol y Mutation.probarConexion', () => {
  const limpieza: RegistroLimpiezaDb = {
    usuarioIds: [],
    productoIds: [],
    pedidoIds: [],
  };

  afterEach(async () => {
    vi.useRealTimers();
    spawnSimulado.mockReset();
    vi.restoreAllMocks();
    await limpiarRegistrosDb(limpieza);
  });

  it('CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan anonimo con UNAUTHENTICATED aun con datos invalidos', async () => {
    const servidor = crearServidorApollo();
    const espiaQuery = vi.spyOn(db, 'query');

    const operaciones: ReadonlyArray<{
      query: string;
      variables?: Record<string, unknown>;
    }> = [
      { query: QUERY_USUARIOS },
      {
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: 'fecha-mala', hasta: '2026-02-30' },
      },
      {
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: 'abc', rol: 'ADMIN' },
      },
      {
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: '127.0.0.1; whoami' },
      },
    ];

    for (const operacion of operaciones) {
      const respuesta = await servidor.executeOperation(operacion, {
        contextValue: construirContexto(null),
      });

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions?.code).toBe('UNAUTHENTICATED');
        expect(primerError?.message).toBe(
          'Necesitás iniciar sesión para realizar esta operación.'
        );
      }
    }

    expect(espiaQuery).not.toHaveBeenCalled();
    expect(spawnSimulado).not.toHaveBeenCalled();
  });

  it('CA-1: usuarios, reportePorOrigen, cambiarRol y probarConexion rechazan CLIENTE, BARISTA y MOZO con FORBIDDEN aun con datos invalidos', async () => {
    const servidor = crearServidorApollo();
    const espiaQuery = vi.spyOn(db, 'query');
    const rolesNoAdmin: readonly Rol[] = ['cliente', 'barista', 'mozo'];

    const operaciones: ReadonlyArray<{
      query: string;
      variables?: Record<string, unknown>;
    }> = [
      { query: QUERY_USUARIOS },
      {
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: 'fecha-mala', hasta: '2026-02-30' },
      },
      {
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: 'abc', rol: 'ADMIN' },
      },
      {
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: '127.0.0.1; whoami' },
      },
    ];

    for (const rol of rolesNoAdmin) {
      for (const operacion of operaciones) {
        const respuesta = await servidor.executeOperation(operacion, {
          contextValue: construirContexto(usuarioSesion(rol, 50)),
        });

        expect(respuesta.body.kind).toBe('single');
        if (respuesta.body.kind === 'single') {
          const primerError = respuesta.body.singleResult.errors?.[0];
          expect(primerError).toBeDefined();
          expect(primerError?.extensions?.code).toBe('FORBIDDEN');
          expect(primerError?.message).toBe('No tenés permisos para realizar esta operación.');
        }
      }
    }

    expect(espiaQuery).not.toHaveBeenCalled();
    expect(spawnSimulado).not.toHaveBeenCalled();
  });

  it('CA-2: cambiarRol rechaza con BAD_USER_INPUT cuando ADMIN intenta cambiar su propio rol', async () => {
    const servidor = crearServidorApollo();
    const adminCreado = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin Propio 017');
    const rolesDestino = ['CLIENTE', 'BARISTA', 'MOZO', 'ADMIN'] as const;

    for (const rolDestino of rolesDestino) {
      const respuesta = await servidor.executeOperation(
        {
          query: MUTACION_CAMBIAR_ROL,
          variables: { usuarioId: String(adminCreado.id), rol: rolDestino },
        },
        {
          contextValue: construirContexto(
            usuarioSesion('admin', adminCreado.id, adminCreado.username)
          ),
        }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
        expect(primerError?.message).toBe('No podés modificar tu propio rol.');
      }
    }

    const { rows } = await db.query<{ rol: string }>('SELECT rol FROM usuarios WHERE id = $1', [
      adminCreado.id,
    ]);
    expect(rows[0]?.rol).toBe('admin');
  });

  it('CA-3: probarConexion rechaza host con metacaracteres o fuera de lista blanca con BAD_USER_INPUT sin invocar spawn', async () => {
    const servidor = crearServidorApollo();
    const hostsInvalidos = [
      '127.0.0.1; whoami',
      '127.0.0.1 && id',
      'evil.com',
      ' 127.0.0.1',
      'LOCALHOST',
    ];

    for (const host of hostsInvalidos) {
      const respuesta = await servidor.executeOperation(
        {
          query: MUTACION_PROBAR_CONEXION,
          variables: { host },
        },
        { contextValue: construirContexto(usuarioSesion('admin', 1, 'admin')) }
      );

      expect(respuesta.body.kind).toBe('single');
      if (respuesta.body.kind === 'single') {
        const primerError = respuesta.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
        expect(primerError?.message).toBe('El host indicado no está permitido.');
        expect(primerError?.message).not.toContain(host);
      }
    }

    expect(spawnSimulado).not.toHaveBeenCalled();
  });

  it('CA-5: Query.usuarios devuelve usuarios ordenados por id con rol en mayusculas y rechaza solicitar password', async () => {
    const servidor = crearServidorApollo();
    const creado = await insertarUsuarioPrueba(limpieza, 'barista', 'Barista Listado 017');

    const respuesta = await servidor.executeOperation(
      { query: QUERY_USUARIOS },
      { contextValue: construirContexto(usuarioSesion('admin', 1, 'admin')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.errors).toBeUndefined();
      const lista = respuesta.body.singleResult.data?.usuarios;
      expect(Array.isArray(lista)).toBe(true);
      if (Array.isArray(lista)) {
        expect(lista.length).toBeGreaterThan(0);

        const idsNumericos: number[] = [];
        for (const item of lista) {
          expect(esUsuarioGraphQL(item)).toBe(true);
          if (esUsuarioGraphQL(item)) {
            expect(Object.keys(item).sort()).toEqual(['id', 'rol', 'usuario']);
            idsNumericos.push(Number(item.id));
          }
        }

        const ordenados = [...idsNumericos].sort((a, b) => a - b);
        expect(idsNumericos).toEqual(ordenados);

        const encontrado = lista.find(
          (item) => esUsuarioGraphQL(item) && item.id === String(creado.id)
        );
        expect(encontrado).toEqual({
          id: String(creado.id),
          usuario: creado.username,
          rol: 'BARISTA',
        });

        const serializado = JSON.stringify(lista);
        expect(serializado).not.toContain('password');
        expect(serializado).not.toContain(creado.passwordHash);
        expect(serializado).not.toContain('$2');
      }
    }

    const respuestaConPassword = await servidor.executeOperation(
      { query: 'query { usuarios { id usuario password } }' },
      { contextValue: construirContexto(usuarioSesion('admin', 1, 'admin')) }
    );

    expect(respuestaConPassword.body.kind).toBe('single');
    if (respuestaConPassword.body.kind === 'single') {
      const primerError = respuestaConPassword.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('GRAPHQL_VALIDATION_FAILED');
    }
  });

  it('CA-6: cambiarRol actualiza unicamente el rol de otro usuario y devuelve Usuario actualizado', async () => {
    const servidor = crearServidorApollo();
    const objetivo = await insertarUsuarioPrueba(limpieza, 'barista', 'Barista Objetivo 017');
    const adminId = objetivo.id === 1 ? 2 : 1;

    const respuesta = await servidor.executeOperation(
      {
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: String(objetivo.id), rol: 'MOZO' },
      },
      { contextValue: construirContexto(usuarioSesion('admin', adminId, 'admin')) }
    );

    expect(respuesta.body.kind).toBe('single');
    if (respuesta.body.kind === 'single') {
      expect(respuesta.body.singleResult.errors).toBeUndefined();
      expect(respuesta.body.singleResult.data?.cambiarRol).toEqual({
        id: String(objetivo.id),
        usuario: objetivo.username,
        rol: 'MOZO',
      });
    }

    const { rows } = await db.query<{
      username: string;
      password: string;
      rol: string;
      nombre: string | null;
    }>('SELECT username, password, rol, nombre FROM usuarios WHERE id = $1', [objetivo.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      username: objetivo.username,
      password: objetivo.passwordHash,
      rol: 'mozo',
      nombre: objetivo.nombre,
    });
  });

  it('CA-6: cambiarRol devuelve NOT_FOUND ante usuarioId inexistente y BAD_USER_INPUT ante usuarioId no numerico', async () => {
    const servidor = crearServidorApollo();
    const contextoAdmin = construirContexto(usuarioSesion('admin', 1, 'admin'));

    const idsInvalidos = ['abc', '0', '-1', '1.5', '', '2147483648'];
    for (const usuarioId of idsInvalidos) {
      const resInvalido = await servidor.executeOperation(
        {
          query: MUTACION_CAMBIAR_ROL,
          variables: { usuarioId, rol: 'MOZO' },
        },
        { contextValue: contextoAdmin }
      );

      expect(resInvalido.body.kind).toBe('single');
      if (resInvalido.body.kind === 'single') {
        const primerError = resInvalido.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
        expect(primerError?.message).toBe('El identificador de usuario es inválido.');
      }
    }

    const resInexistente = await servidor.executeOperation(
      {
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: '999999999', rol: 'MOZO' },
      },
      { contextValue: contextoAdmin }
    );

    expect(resInexistente.body.kind).toBe('single');
    if (resInexistente.body.kind === 'single') {
      const primerError = resInexistente.body.singleResult.errors?.[0];
      expect(primerError).toBeDefined();
      expect(primerError?.extensions?.code).toBe('NOT_FOUND');
      expect(primerError?.message).toBe('El usuario solicitado no existe.');
    }
  });

  it('CA-7: Query.reportePorOrigen agrupa ventas por origen excluyendo pasteleria y pedidos cancelados', async () => {
    const servidor = crearServidorApollo();
    const contextoAdmin = construirContexto(usuarioSesion('admin', 1, 'admin'));

    const obtenerReporte = async (): Promise<ReporteOrigenGraphQL[]> => {
      const res = await servidor.executeOperation(
        { query: QUERY_REPORTE_POR_ORIGEN },
        { contextValue: contextoAdmin }
      );
      expect(res.body.kind).toBe('single');
      if (res.body.kind !== 'single') {
        throw new Error('Se esperaba respuesta single.');
      }
      expect(res.body.singleResult.errors).toBeUndefined();
      const filas = res.body.singleResult.data?.reportePorOrigen;
      expect(Array.isArray(filas)).toBe(true);
      if (!Array.isArray(filas)) {
        throw new Error('Se esperaba un arreglo en reportePorOrigen.');
      }
      for (const fila of filas) {
        expect(esReporteOrigenGraphQL(fila)).toBe(true);
      }
      return filas.filter(esReporteOrigenGraphQL);
    };

    const antes = await obtenerReporte();
    const mapaAntes = new Map(antes.map((f) => [f.origen, f]));

    const prodEtiopia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Etiopía',
      precioBase: 1600,
    });
    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1100,
    });
    const prodColombia = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Colombia',
      precioBase: 1300,
    });
    const prodPasteleria = await insertarProductoPrueba(limpieza, {
      tipo: 'pasteleria',
      variedad: null,
      precioBase: 850,
    });
    await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Ruanda_Sin_Ventas_017',
      precioBase: 1900,
    });

    await insertarPedidoConItem(limpieza, {
      productoId: prodEtiopia,
      cantidad: 2,
      precioUnitario: 1600,
      estado: 'entregado',
      creadoEnIso: '2031-08-05T10:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 3,
      precioUnitario: 1100,
      estado: 'en_preparacion',
      creadoEnIso: '2031-08-05T11:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodColombia,
      cantidad: 4,
      precioUnitario: 1300,
      estado: 'entregado',
      creadoEnIso: '2031-08-05T12:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodPasteleria,
      cantidad: 6,
      precioUnitario: 850,
      estado: 'entregado',
      creadoEnIso: '2031-08-05T12:15:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 9,
      precioUnitario: 1100,
      estado: 'CANCELADO',
      creadoEnIso: '2031-08-05T13:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodEtiopia,
      cantidad: 5,
      precioUnitario: 1600,
      estado: 'cancelado',
      creadoEnIso: '2031-08-05T14:00:00-03:00',
    });

    const despues = await obtenerReporte();
    const mapaDespues = new Map(despues.map((f) => [f.origen, f]));
    const origenes = despues.map((f) => f.origen);

    expect(origenes).not.toContain('Ruanda_Sin_Ventas_017');
    expect(origenes.indexOf('Brasil')).toBeGreaterThanOrEqual(0);
    expect(origenes.indexOf('Colombia')).toBeGreaterThan(origenes.indexOf('Brasil'));
    expect(origenes.indexOf('Etiopía')).toBeGreaterThan(origenes.indexOf('Colombia'));

    for (const fila of despues) {
      expect(Number.isInteger(fila.unidades)).toBe(true);
      expect(Number.isInteger(fila.facturado)).toBe(true);
    }

    const delta = (origen: string) => {
      const prev = mapaAntes.get(origen) ?? { unidades: 0, facturado: 0 };
      const curr = mapaDespues.get(origen) ?? { unidades: 0, facturado: 0 };
      return {
        unidades: curr.unidades - prev.unidades,
        facturado: curr.facturado - prev.facturado,
      };
    };

    expect(delta('Brasil')).toEqual({ unidades: 3, facturado: 3300 });
    expect(delta('Colombia')).toEqual({ unidades: 4, facturado: 5200 });
    expect(delta('Etiopía')).toEqual({ unidades: 2, facturado: 3200 });
  });

  it('CA-8: Query.reportePorOrigen filtra por desde y hasta en -03:00 incluyendo pedido de 23:30 Argentina y rechaza fechas invalidas', async () => {
    const servidor = crearServidorApollo();
    const contextoAdmin = construirContexto(usuarioSesion('admin', 1, 'admin'));

    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1000,
    });
    const prodColombia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Colombia',
      precioBase: 1500,
    });

    // 23:30 hora Argentina del 2031-06-15 (= 2031-06-16T02:30:00.000Z)
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 2,
      precioUnitario: 1000,
      estado: 'entregado',
      creadoEnIso: '2031-06-15T23:30:00-03:00',
    });

    // 00:05 hora Argentina del 2031-06-16 (= 2031-06-16T03:05:00.000Z)
    await insertarPedidoConItem(limpieza, {
      productoId: prodColombia,
      cantidad: 3,
      precioUnitario: 1500,
      estado: 'entregado',
      creadoEnIso: '2031-06-16T00:05:00-03:00',
    });

    const resDia15 = await servidor.executeOperation(
      {
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: '2031-06-15', hasta: '2031-06-15' },
      },
      { contextValue: contextoAdmin }
    );
    expect(resDia15.body.kind).toBe('single');
    if (resDia15.body.kind === 'single') {
      expect(resDia15.body.singleResult.errors).toBeUndefined();
      expect(resDia15.body.singleResult.data?.reportePorOrigen).toEqual([
        { origen: 'Brasil', unidades: 2, facturado: 2000 },
      ]);
    }

    const resDesde16 = await servidor.executeOperation(
      {
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: '2031-06-16', hasta: null },
      },
      { contextValue: contextoAdmin }
    );
    expect(resDesde16.body.kind).toBe('single');
    if (resDesde16.body.kind === 'single') {
      expect(resDesde16.body.singleResult.errors).toBeUndefined();
      expect(resDesde16.body.singleResult.data?.reportePorOrigen).toEqual([
        { origen: 'Colombia', unidades: 3, facturado: 4500 },
      ]);
    }

    const casosInvalidos: ReadonlyArray<{
      variables: { desde?: string; hasta?: string };
      mensajeEsperado: string;
      valorNoReflejado: string;
    }> = [
      {
        variables: { desde: '2026-02-30' },
        mensajeEsperado: 'La fecha indicada no existe en el calendario.',
        valorNoReflejado: '2026-02-30',
      },
      {
        variables: { desde: '' },
        mensajeEsperado: 'La fecha debe tener formato YYYY-MM-DD.',
        valorNoReflejado: '2031-06-15',
      },
      {
        variables: { hasta: ' 2031-06-15 ' },
        mensajeEsperado: 'La fecha debe tener formato YYYY-MM-DD.',
        valorNoReflejado: '2031-06-15',
      },
      {
        variables: { desde: '15/06/2031' },
        mensajeEsperado: 'La fecha debe tener formato YYYY-MM-DD.',
        valorNoReflejado: '15/06/2031',
      },
      {
        variables: { desde: '2031-06-20', hasta: '2031-06-10' },
        mensajeEsperado: "La fecha 'desde' no puede ser posterior a la fecha 'hasta'.",
        valorNoReflejado: '2031-06-20',
      },
    ];

    for (const caso of casosInvalidos) {
      const resError = await servidor.executeOperation(
        {
          query: QUERY_REPORTE_POR_ORIGEN,
          variables: caso.variables,
        },
        { contextValue: contextoAdmin }
      );
      expect(resError.body.kind).toBe('single');
      if (resError.body.kind === 'single') {
        const primerError = resError.body.singleResult.errors?.[0];
        expect(primerError).toBeDefined();
        expect(primerError?.extensions?.code).toBe('BAD_USER_INPUT');
        expect(primerError?.message).toBe(caso.mensajeEsperado);
        expect(primerError?.message).not.toContain(caso.valorNoReflejado);
      }
    }
  });

  it('CA-9: probarConexion con host permitido devuelve true si ping termina con 0 y false si falla o vence timeout', async () => {
    const servidor = crearServidorApollo();
    const contextoAdmin = construirContexto(usuarioSesion('admin', 1, 'admin'));

    // Caso éxito (código 0)
    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 0));
      return proc as unknown as ChildProcess;
    });

    const resExito = await servidor.executeOperation(
      {
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: '127.0.0.1' },
      },
      { contextValue: contextoAdmin }
    );
    expect(spawnSimulado).toHaveBeenCalledWith('ping', ['-c', '3', '127.0.0.1'], {
      shell: false,
    });
    expect(resExito.body.kind).toBe('single');
    if (resExito.body.kind === 'single') {
      expect(resExito.body.singleResult.errors).toBeUndefined();
      expect(resExito.body.singleResult.data?.probarConexion).toBe(true);
    }

    // Caso código distinto de 0
    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 1));
      return proc as unknown as ChildProcess;
    });

    const resCodigoError = await servidor.executeOperation(
      {
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: 'localhost' },
      },
      { contextValue: contextoAdmin }
    );
    expect(resCodigoError.body.kind).toBe('single');
    if (resCodigoError.body.kind === 'single') {
      expect(resCodigoError.body.singleResult.errors).toBeUndefined();
      expect(resCodigoError.body.singleResult.data?.probarConexion).toBe(false);
    }

    // Caso evento error
    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('error', new Error('ENOENT')));
      return proc as unknown as ChildProcess;
    });

    const resEventoError = await servidor.executeOperation(
      {
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: 'google.com' },
      },
      { contextValue: contextoAdmin }
    );
    expect(resEventoError.body.kind).toBe('single');
    if (resEventoError.body.kind === 'single') {
      expect(resEventoError.body.singleResult.errors).toBeUndefined();
      expect(resEventoError.body.singleResult.data?.probarConexion).toBe(false);
    }

    // Caso timeout de 5000 ms con relojes simulados
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const procColgado = crearProcesoSimulado();
      spawnSimulado.mockImplementationOnce(() => procColgado as unknown as ChildProcess);

      const promesaTimeout = servidor.executeOperation(
        {
          query: MUTACION_PROBAR_CONEXION,
          variables: { host: '8.8.8.8' },
        },
        { contextValue: contextoAdmin }
      );

      await vi.advanceTimersByTimeAsync(5000);
      const resTimeout = await promesaTimeout;

      expect(procColgado.kill).toHaveBeenCalledTimes(1);
      expect(resTimeout.body.kind).toBe('single');
      if (resTimeout.body.kind === 'single') {
        expect(resTimeout.body.singleResult.errors).toBeUndefined();
        expect(resTimeout.body.singleResult.data?.probarConexion).toBe(false);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
