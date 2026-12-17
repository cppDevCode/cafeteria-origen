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
import { reiniciarRateLimitLogin } from '../../src/graphql/rate-limit';
import { crearServidorApollo } from '../../src/graphql/servidor';
import { sesiones } from '../../src/middleware/sesion';
import {
  cambiarRolConCliente,
  cargarUsuariosConCliente,
  cerrarSesionAdminConCliente,
  consultarReporteConCliente,
  iniciarSesionAdminConCliente,
  MENSAJE_CONEXION_FALLIDA,
  MENSAJE_CONEXION_OK,
  probarConexionConCliente,
  subirImagenConCliente,
  verificarSesionAdminConCliente,
  type ElementoFeedbackAdminUI,
  type EstadoAdminUI,
  type FuncionConsultarAdmin,
  type UsuarioAdminUI,
} from '../../src/public/js/admin.js';
import { consultar, ErrorGraphQL } from '../../src/public/js/graphql.js';
import type { Rol, TipoProducto, UsuarioSesion, Variedad } from '../../src/tipos';

interface ProcesoSimulado extends EventEmitter {
  kill: ReturnType<typeof vi.fn>;
}

interface RegistroLimpieza {
  usuarioIds: number[];
  productoIds: number[];
  pedidoIds: number[];
}

function crearProcesoSimulado(): ProcesoSimulado {
  const emisor = new EventEmitter();
  const kill = vi.fn(() => true);
  return Object.assign(emisor, { kill });
}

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

async function insertarUsuarioPrueba(
  registro: RegistroLimpieza,
  rol: Rol,
  nombre = 'Usuario Resolver 021'
): Promise<{ id: number; username: string; claveEfimera: string; nombre: string }> {
  const username = `test_021_res_${crypto.randomUUID().slice(0, 12)}`;
  const claveEfimera = crypto.randomBytes(16).toString('hex');
  const passwordHash = await bcrypt.hash(claveEfimera, 12);
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO usuarios (username, password, rol, nombre)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [username, passwordHash, rol, nombre]
  );
  const id = rows[0].id;
  registro.usuarioIds.push(id);
  return { id, username, claveEfimera, nombre };
}

async function insertarProductoPrueba(
  registro: RegistroLimpieza,
  datos: {
    tipo: TipoProducto;
    variedad: Variedad | null;
    precioBase: number;
  }
): Promise<number> {
  const nombre = `test_021_res_${crypto.randomUUID()}`;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [nombre, datos.tipo, datos.variedad, 'Mediano', 18, datos.precioBase, 0, 'Producto 021']
  );
  const id = rows[0].id;
  registro.productoIds.push(id);
  return id;
}

async function insertarPedidoConItem(
  registro: RegistroLimpieza,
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
    ['98', '__test_021_res__', datos.estado, total, datos.creadoEnIso]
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

async function limpiarTodo(registro: RegistroLimpieza): Promise<void> {
  for (const pedidoId of registro.pedidoIds) {
    await db.query('DELETE FROM pedido_items WHERE pedido_id = $1', [pedidoId]);
  }
  for (const pedidoId of registro.pedidoIds) {
    await db.query('DELETE FROM pedidos WHERE id = $1', [pedidoId]);
  }
  registro.pedidoIds.length = 0;

  for (const productoId of registro.productoIds) {
    await db.query('DELETE FROM productos WHERE id = $1', [productoId]);
  }
  registro.productoIds.length = 0;

  for (const usuarioId of registro.usuarioIds) {
    await db.query('DELETE FROM usuarios WHERE id = $1', [usuarioId]);
  }
  registro.usuarioIds.length = 0;
}

function crearEstadoInicial(): EstadoAdminUI {
  return {
    usuario: null,
    usuarios: [],
    reporte: [],
  };
}

function crearFeedback(): ElementoFeedbackAdminUI {
  return { className: '', textContent: '' };
}

describe('021 — Nivel Resolvers/Controlador: flujos inyectables de admin.js sobre ApolloServer', () => {
  const limpieza: RegistroLimpieza = {
    usuarioIds: [],
    productoIds: [],
    pedidoIds: [],
  };

  afterEach(async () => {
    reiniciarRateLimitLogin();
    sesiones.clear();
    spawnSimulado.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await limpiarTodo(limpieza);
  });

  it('CA-4: verificarSesionAdminConCliente distingue anonimo, no-ADMIN y ADMIN sin consultar datos administrativos sin permiso', async () => {
    // 1. Sesión anónima (yo === null)
    const fetchAnon = crearFetchSobreApollo(null);
    vi.stubGlobal('fetch', fetchAnon);
    const llamadasAnon = vi.fn();
    const consultarAnon: FuncionConsultarAdmin = (op, vars) => {
      llamadasAnon(op, vars);
      return consultar(op, vars);
    };

    const onSinSesionAnon = vi.fn();
    const onSinPermisosAnon = vi.fn();
    const onAutorizadoAnon = vi.fn();

    await verificarSesionAdminConCliente({
      consultarFn: consultarAnon,
      onSinSesion: onSinSesionAnon,
      onSinPermisos: onSinPermisosAnon,
      onAutorizado: onAutorizadoAnon,
      feedbackEl: crearFeedback(),
    });

    expect(onSinSesionAnon).toHaveBeenCalledTimes(1);
    expect(onSinPermisosAnon).not.toHaveBeenCalled();
    expect(onAutorizadoAnon).not.toHaveBeenCalled();
    expect(llamadasAnon).toHaveBeenCalledTimes(1);
    expect(String(llamadasAnon.mock.calls[0]?.[0])).toContain('SesionActualAdmin');
    expect(String(llamadasAnon.mock.calls[0]?.[0])).not.toContain('usuarios');
    expect(String(llamadasAnon.mock.calls[0]?.[0])).not.toContain('reportePorOrigen');

    // 2. Roles autenticados sin rol ADMIN (CLIENTE, BARISTA, MOZO)
    const casosNoAdmin: ReadonlyArray<{ rolDominio: Rol; rolGraphQL: string }> = [
      { rolDominio: 'cliente', rolGraphQL: 'CLIENTE' },
      { rolDominio: 'barista', rolGraphQL: 'BARISTA' },
      { rolDominio: 'mozo', rolGraphQL: 'MOZO' },
    ];

    for (const caso of casosNoAdmin) {
      const fetchNoAdmin = crearFetchSobreApollo({
        id: 20,
        username: `u_${caso.rolDominio}`,
        rol: caso.rolDominio,
        nombre: `Usuario ${caso.rolDominio}`,
      });
      vi.stubGlobal('fetch', fetchNoAdmin);

      const onSinSesion = vi.fn();
      const onSinPermisos = vi.fn<(u: UsuarioAdminUI) => void>();
      const onAutorizado = vi.fn();

      await verificarSesionAdminConCliente({
        consultarFn: consultar,
        onSinSesion,
        onSinPermisos,
        onAutorizado,
        feedbackEl: crearFeedback(),
      });

      expect(onSinPermisos).toHaveBeenCalledTimes(1);
      expect(onSinPermisos).toHaveBeenCalledWith({
        id: '20',
        usuario: `u_${caso.rolDominio}`,
        rol: caso.rolGraphQL,
      });
      expect(onSinSesion).not.toHaveBeenCalled();
      expect(onAutorizado).not.toHaveBeenCalled();
      expect(fetchNoAdmin).toHaveBeenCalledTimes(1);
    }

    // 3. Sesión ADMIN
    const fetchAdmin = crearFetchSobreApollo({
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });
    vi.stubGlobal('fetch', fetchAdmin);

    const onSinSesionAdmin = vi.fn();
    const onSinPermisosAdmin = vi.fn();
    const onAutorizadoAdmin = vi.fn<(u: UsuarioAdminUI) => void>();

    await verificarSesionAdminConCliente({
      consultarFn: consultar,
      onSinSesion: onSinSesionAdmin,
      onSinPermisos: onSinPermisosAdmin,
      onAutorizado: onAutorizadoAdmin,
      feedbackEl: crearFeedback(),
    });

    expect(onAutorizadoAdmin).toHaveBeenCalledTimes(1);
    expect(onAutorizadoAdmin).toHaveBeenCalledWith({
      id: '1',
      usuario: 'admin',
      rol: 'ADMIN',
    });
    expect(onSinSesionAdmin).not.toHaveBeenCalled();
    expect(onSinPermisosAdmin).not.toHaveBeenCalled();

    // 4. Error de red
    const feedbackRed = crearFeedback();
    const onSinSesionRed = vi.fn();
    await verificarSesionAdminConCliente({
      consultarFn: async () => {
        throw new TypeError('Failed to fetch');
      },
      onSinSesion: onSinSesionRed,
      onSinPermisos: vi.fn(),
      onAutorizado: vi.fn(),
      feedbackEl: feedbackRed,
    });

    expect(onSinSesionRed).toHaveBeenCalledTimes(1);
    expect(feedbackRed.className).toContain('is-error');
    expect(feedbackRed.textContent).toBe('Error de conexión con el servidor.');
  });

  it(
    'CA-4: iniciarSesionAdminConCliente y cerrarSesionAdminConCliente ejecutan LoginAdmin y LogoutAdmin y manejan errores con textContent',
    async () => {
      const adminTmp = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin Login 021');
      const baristaTmp = await insertarUsuarioPrueba(limpieza, 'barista', 'Barista Login 021');
      const claveErronea = crypto.randomBytes(12).toString('hex');

      vi.stubGlobal('fetch', crearFetchSobreApollo(null));

      // Campos vacíos -> BAD_USER_INPUT
      const feedbackVacio = crearFeedback();
      const onAutorizadoVacio = vi.fn();
      const onSinPermisosVacio = vi.fn();
      await iniciarSesionAdminConCliente({
        consultarFn: consultar,
        usuario: '',
        contrasena: '',
        feedbackEl: feedbackVacio,
        onSinPermisos: onSinPermisosVacio,
        onAutorizado: onAutorizadoVacio,
        resetFormFn: vi.fn(),
      });
      expect(feedbackVacio.className).toContain('is-error');
      expect(feedbackVacio.textContent).toBe('Debés ingresar usuario y contraseña.');
      expect(onAutorizadoVacio).not.toHaveBeenCalled();
      expect(onSinPermisosVacio).not.toHaveBeenCalled();

      // Contraseña incorrecta -> UNAUTHENTICATED
      const feedbackInvalido = crearFeedback();
      await iniciarSesionAdminConCliente({
        consultarFn: consultar,
        usuario: adminTmp.username,
        contrasena: claveErronea,
        feedbackEl: feedbackInvalido,
        onSinPermisos: vi.fn(),
        onAutorizado: vi.fn(),
        resetFormFn: vi.fn(),
      });
      expect(feedbackInvalido.className).toContain('is-error');
      expect(feedbackInvalido.textContent).toBe('Usuario o contraseña incorrectos.');

      // Login válido con rol distinto de ADMIN -> onSinPermisos sin autorizar panel
      const feedbackBarista = crearFeedback();
      const onSinPermisosBarista = vi.fn<(u: UsuarioAdminUI) => void>();
      const onAutorizadoBarista = vi.fn();
      const resetBarista = vi.fn();
      await iniciarSesionAdminConCliente({
        consultarFn: consultar,
        usuario: baristaTmp.username,
        contrasena: baristaTmp.claveEfimera,
        feedbackEl: feedbackBarista,
        onSinPermisos: onSinPermisosBarista,
        onAutorizado: onAutorizadoBarista,
        resetFormFn: resetBarista,
      });
      expect(onSinPermisosBarista).toHaveBeenCalledWith({
        id: String(baristaTmp.id),
        usuario: baristaTmp.username,
        rol: 'BARISTA',
      });
      expect(onAutorizadoBarista).not.toHaveBeenCalled();
      expect(resetBarista).toHaveBeenCalledTimes(1);

      // Login válido con rol ADMIN -> onAutorizado
      const feedbackAdmin = crearFeedback();
      const onAutorizadoAdmin = vi.fn<(u: UsuarioAdminUI) => void>();
      const onSinPermisosAdmin = vi.fn();
      const resetAdmin = vi.fn();
      await iniciarSesionAdminConCliente({
        consultarFn: consultar,
        usuario: adminTmp.username,
        contrasena: adminTmp.claveEfimera,
        feedbackEl: feedbackAdmin,
        onSinPermisos: onSinPermisosAdmin,
        onAutorizado: onAutorizadoAdmin,
        resetFormFn: resetAdmin,
      });
      expect(onAutorizadoAdmin).toHaveBeenCalledWith({
        id: String(adminTmp.id),
        usuario: adminTmp.username,
        rol: 'ADMIN',
      });
      expect(onSinPermisosAdmin).not.toHaveBeenCalled();
      expect(resetAdmin).toHaveBeenCalledTimes(1);
      expect(feedbackAdmin.textContent).toBe('');

      // Logout exitoso limpia el estado en memoria y dispara onCerrado
      const estado: EstadoAdminUI = {
        usuario: { id: String(adminTmp.id), usuario: adminTmp.username, rol: 'ADMIN' },
        usuarios: [{ id: String(adminTmp.id), usuario: adminTmp.username, rol: 'ADMIN' }],
        reporte: [{ origen: 'Brasil', unidades: 2, facturado: 10000 }],
      };
      const onCerradoOk = vi.fn();
      await cerrarSesionAdminConCliente({
        consultarFn: consultar,
        estado,
        onCerrado: onCerradoOk,
      });
      expect(estado.usuario).toBeNull();
      expect(estado.usuarios).toEqual([]);
      expect(estado.reporte).toEqual([]);
      expect(onCerradoOk).toHaveBeenCalledTimes(1);

      // Logout con fallo remoto igual limpia estado local y dispara onCerrado
      const estadoError: EstadoAdminUI = {
        usuario: { id: String(adminTmp.id), usuario: adminTmp.username, rol: 'ADMIN' },
        usuarios: [{ id: String(adminTmp.id), usuario: adminTmp.username, rol: 'ADMIN' }],
        reporte: [{ origen: 'Colombia', unidades: 1, facturado: 7360 }],
      };
      const onCerradoError = vi.fn();
      await cerrarSesionAdminConCliente({
        consultarFn: async () => {
          throw new TypeError('Failed to fetch');
        },
        estado: estadoError,
        onCerrado: onCerradoError,
      });
      expect(estadoError.usuario).toBeNull();
      expect(estadoError.usuarios).toEqual([]);
      expect(estadoError.reporte).toEqual([]);
      expect(onCerradoError).toHaveBeenCalledTimes(1);
    },
    15_000
  );

  it(
    'CA-1: cargarUsuariosConCliente y cambiarRolConCliente actualizan rol de otro usuario via consultar() y renderizan confirmacion con textContent',
    async () => {
      const adminTmp = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin Cambio Rol');
      const objetivo = await insertarUsuarioPrueba(limpieza, 'cliente', 'Cliente Objetivo');

      vi.stubGlobal(
        'fetch',
        crearFetchSobreApollo({
          id: adminTmp.id,
          username: adminTmp.username,
          rol: 'admin',
          nombre: adminTmp.nombre,
        })
      );

      const estado = crearEstadoInicial();
      const feedbackEl = crearFeedback();
      const renderUsuariosFn = vi.fn();

      await cargarUsuariosConCliente({
        consultarFn: consultar,
        estado,
        feedbackEl,
        renderUsuariosFn,
      });

      expect(renderUsuariosFn).toHaveBeenCalledTimes(1);
      const encontrado = estado.usuarios.find((u) => u.id === String(objetivo.id));
      expect(encontrado).toEqual({
        id: String(objetivo.id),
        usuario: objetivo.username,
        rol: 'CLIENTE',
      });

      const selectEl = {
        value: 'BARISTA',
        disabled: false,
        dataset: { rolActual: 'CLIENTE' },
      };

      await cambiarRolConCliente({
        consultarFn: consultar,
        usuarioId: objetivo.id,
        nuevoRol: 'BARISTA',
        rolAnterior: 'CLIENTE',
        selectEl,
        estado,
        feedbackEl,
        renderUsuariosFn,
      });

      expect(feedbackEl.className).toContain('is-ok');
      expect(feedbackEl.textContent).toContain(objetivo.username);
      expect(feedbackEl.textContent).toContain('BARISTA');
      expect(selectEl.dataset.rolActual).toBe('BARISTA');
      expect(renderUsuariosFn).toHaveBeenCalledTimes(2);
      expect(estado.usuarios.find((u) => u.id === String(objetivo.id))?.rol).toBe('BARISTA');

      // Ante error en cargarUsuariosConCliente se conserva el listado previo y se muestra error
      const usuariosPrevios = estado.usuarios.map((u) => ({ ...u }));
      await cargarUsuariosConCliente({
        consultarFn: async () => {
          throw new ErrorGraphQL('No tenés permisos para realizar esta operación.', {
            code: 'FORBIDDEN',
            status: 200,
          });
        },
        estado,
        feedbackEl,
        renderUsuariosFn,
      });
      expect(feedbackEl.className).toContain('is-error');
      expect(feedbackEl.textContent).toBe('No tenés permisos para realizar esta operación.');
      expect(estado.usuarios).toEqual(usuariosPrevios);
    },
    15_000
  );

  it(
    'CA-5: cambiarRolConCliente ante auto-cambio de rol (Falla #19) muestra error del servidor con textContent y revierte el select',
    async () => {
      const adminPropio = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin Falla 19');

      vi.stubGlobal(
        'fetch',
        crearFetchSobreApollo({
          id: adminPropio.id,
          username: adminPropio.username,
          rol: 'admin',
          nombre: adminPropio.nombre,
        })
      );

      const estado: EstadoAdminUI = {
        usuario: { id: String(adminPropio.id), usuario: adminPropio.username, rol: 'ADMIN' },
        usuarios: [{ id: String(adminPropio.id), usuario: adminPropio.username, rol: 'ADMIN' }],
        reporte: [],
      };
      const selectEl = {
        value: 'CLIENTE',
        disabled: false,
        dataset: { rolActual: 'ADMIN' },
      };
      const feedbackEl = crearFeedback();
      const renderUsuariosFn = vi.fn();

      expect(selectEl.disabled).toBe(false);

      await cambiarRolConCliente({
        consultarFn: consultar,
        usuarioId: adminPropio.id,
        nuevoRol: 'CLIENTE',
        rolAnterior: 'ADMIN',
        selectEl,
        estado,
        feedbackEl,
        renderUsuariosFn,
      });

      expect(feedbackEl.className).toContain('is-error');
      expect(feedbackEl.textContent).toBe('No podés modificar tu propio rol.');
      expect(selectEl.value).toBe('ADMIN');
      expect(estado.usuarios[0]?.rol).toBe('ADMIN');
      expect(renderUsuariosFn).not.toHaveBeenCalled();
    },
    15_000
  );

  it('CA-1: consultarReporteConCliente consulta ReportePorOrigenAdmin con y sin fechas y muestra errores de fecha invalida con textContent', async () => {
    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1400,
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 3,
      precioUnitario: 1400,
      estado: 'entregado',
      creadoEnIso: '2031-08-10T14:00:00-03:00',
    });

    vi.stubGlobal(
      'fetch',
      crearFetchSobreApollo({
        id: 1,
        username: 'admin',
        rol: 'admin',
        nombre: 'Administración',
      })
    );

    const estado = crearEstadoInicial();
    const feedbackEl = crearFeedback();
    const renderReporteFn = vi.fn();

    // Sin fechas (cadenas vacías / con espacios deben omitirse en variables)
    const llamadasConsultar = vi.fn();
    const consultarSpy: FuncionConsultarAdmin = (op, vars) => {
      llamadasConsultar(op, vars);
      return consultar(op, vars);
    };

    await consultarReporteConCliente({
      consultarFn: consultarSpy,
      desde: '',
      hasta: '   ',
      estado,
      feedbackEl,
      renderReporteFn,
    });

    expect(llamadasConsultar).toHaveBeenCalledTimes(1);
    expect(llamadasConsultar.mock.calls[0]?.[1]).toEqual({});
    expect(feedbackEl.className).toContain('is-ok');
    expect(estado.reporte.some((f) => f.origen === 'Brasil')).toBe(true);
    expect(renderReporteFn).toHaveBeenCalledTimes(1);

    // Con fechas válidas que incluyen el pedido insertado
    await consultarReporteConCliente({
      consultarFn: consultar,
      desde: '2031-08-10',
      hasta: '2031-08-10',
      estado,
      feedbackEl,
      renderReporteFn,
    });

    expect(feedbackEl.className).toContain('is-ok');
    expect(estado.reporte).toEqual([{ origen: 'Brasil', unidades: 3, facturado: 4200 }]);

    // Rango sin ventas
    await consultarReporteConCliente({
      consultarFn: consultar,
      desde: '2035-01-01',
      hasta: '2035-01-02',
      estado,
      feedbackEl,
      renderReporteFn,
    });

    expect(estado.reporte).toEqual([]);
    expect(feedbackEl.textContent).toBe('No hay ventas registradas para ese período.');

    // Fecha inexistente -> BAD_USER_INPUT
    const reportePrevio = [{ origen: 'Brasil', unidades: 3, facturado: 4200 }];
    estado.reporte = [...reportePrevio];

    await consultarReporteConCliente({
      consultarFn: consultar,
      desde: '2026-02-30',
      hasta: '',
      estado,
      feedbackEl,
      renderReporteFn,
    });

    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe('La fecha indicada no existe en el calendario.');
    expect(estado.reporte).toEqual(reportePrevio);

    // Rango invertido -> BAD_USER_INPUT
    await consultarReporteConCliente({
      consultarFn: consultar,
      desde: '2031-08-20',
      hasta: '2031-08-10',
      estado,
      feedbackEl,
      renderReporteFn,
    });

    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe(
      "La fecha 'desde' no puede ser posterior a la fecha 'hasta'."
    );
    expect(estado.reporte).toEqual(reportePrevio);
  });

  it('CA-5: probarConexionConCliente diferencia true, false y host no permitido con textContent sin reflejar entrada', async () => {
    vi.stubGlobal(
      'fetch',
      crearFetchSobreApollo({
        id: 1,
        username: 'admin',
        rol: 'admin',
        nombre: 'Administración',
      })
    );

    const salidaEl = { textContent: '' as string | null };

    // 1. Conexión exitosa (true)
    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 0));
      return proc as unknown as ChildProcess;
    });

    await probarConexionConCliente({
      consultarFn: consultar,
      host: '127.0.0.1',
      salidaEl,
    });
    expect(salidaEl.textContent).toBe(MENSAJE_CONEXION_OK);

    // 2. Host permitido pero sin respuesta (false)
    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 1));
      return proc as unknown as ChildProcess;
    });

    await probarConexionConCliente({
      consultarFn: consultar,
      host: 'localhost',
      salidaEl,
    });
    expect(salidaEl.textContent).toBe(MENSAJE_CONEXION_FALLIDA);

    // 3. Host no permitido con intento de inyección -> BAD_USER_INPUT sin reflejar entrada
    const llamadasPrevias = spawnSimulado.mock.calls.length;
    const hostMalicioso = '127.0.0.1; whoami';

    await probarConexionConCliente({
      consultarFn: consultar,
      host: hostMalicioso,
      salidaEl,
    });
    expect(salidaEl.textContent).toBe('El host indicado no está permitido.');
    expect(salidaEl.textContent).not.toContain(hostMalicioso);
    expect(salidaEl.textContent).not.toContain('whoami');
    expect(spawnSimulado).toHaveBeenCalledTimes(llamadasPrevias);

    // 4. Error de red
    await probarConexionConCliente({
      consultarFn: async () => {
        throw new TypeError('Failed to fetch');
      },
      host: 'localhost',
      salidaEl,
    });
    expect(salidaEl.textContent).toBe('Error de conexión con el servidor.');
  });

  it('CA-5: subirImagenConCliente delega en subirImagenAdmin, valida archivo seleccionado y muestra resultado o error con textContent', async () => {
    const feedbackEl = crearFeedback();
    const subirImagenFn = vi.fn();
    const leerComoBase64Fn = vi.fn();
    const resetFormFn = vi.fn();

    // 1. Sin archivo seleccionado -> validación previa en UI sin invocar cliente
    await subirImagenConCliente({
      subirImagenFn,
      archivo: null,
      leerComoBase64Fn,
      feedbackEl,
      resetFormFn,
    });
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe('Elegí un archivo primero.');
    expect(subirImagenFn).not.toHaveBeenCalled();
    expect(leerComoBase64Fn).not.toHaveBeenCalled();
    expect(resetFormFn).not.toHaveBeenCalled();

    // 2. Archivo válido -> lee base64, delega en subirImagenAdmin, muestra URL y resetea formulario
    subirImagenFn.mockResolvedValueOnce({
      mensaje: 'Archivo subido.',
      url: '/uploads/logo-origen.png',
      bytes: 256,
    });
    leerComoBase64Fn.mockResolvedValueOnce('iVBORw0KGgo=');

    await subirImagenConCliente({
      subirImagenFn,
      archivo: { name: 'logo-origen.png' },
      leerComoBase64Fn,
      feedbackEl,
      resetFormFn,
    });
    expect(leerComoBase64Fn).toHaveBeenCalledWith({ name: 'logo-origen.png' });
    expect(subirImagenFn).toHaveBeenCalledWith({
      nombre: 'logo-origen.png',
      contenidoBase64: 'iVBORw0KGgo=',
    });
    expect(feedbackEl.className).toContain('is-ok');
    expect(feedbackEl.textContent).toBe('Imagen subida en /uploads/logo-origen.png');
    expect(resetFormFn).toHaveBeenCalledTimes(1);

    // 3. Error de negocio desde subirImagenAdmin
    subirImagenFn.mockRejectedValueOnce(
      new ErrorGraphQL('Extensión no permitida.', { status: 400 })
    );
    leerComoBase64Fn.mockResolvedValueOnce('PGgxPmhvbGE8L2gxPg==');

    await subirImagenConCliente({
      subirImagenFn,
      archivo: { name: 'invalido.html' },
      leerComoBase64Fn,
      feedbackEl,
      resetFormFn,
    });
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe('Extensión no permitida.');
    expect(resetFormFn).toHaveBeenCalledTimes(1);

    // 4. Error de red
    subirImagenFn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    leerComoBase64Fn.mockResolvedValueOnce('iVBORw0KGgo=');

    await subirImagenConCliente({
      subirImagenFn,
      archivo: { name: 'red.png' },
      leerComoBase64Fn,
      feedbackEl,
      resetFormFn,
    });
    expect(feedbackEl.className).toContain('is-error');
    expect(feedbackEl.textContent).toBe('Error de conexión con el servidor.');
  });
});
