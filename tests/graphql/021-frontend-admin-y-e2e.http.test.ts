import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { ChildProcess, SpawnOptions } from 'node:child_process';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

const spawnSimulado = vi.hoisted(() =>
  vi.fn<(command: string, args?: readonly string[], options?: SpawnOptions) => ChildProcess>()
);

vi.mock('node:child_process', () => ({
  spawn: spawnSimulado,
}));

import app from '../../src/app';
import config from '../../src/config';
import * as db from '../../src/db';
import { reiniciarRateLimitLogin } from '../../src/graphql/rate-limit';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
import {
  MUTATION_CAMBIAR_ROL_ADMIN,
  MUTATION_LOGIN_ADMIN,
  MUTATION_LOGOUT_ADMIN,
  MUTATION_PROBAR_CONEXION_ADMIN,
  QUERY_REPORTE_POR_ORIGEN_ADMIN,
  QUERY_SESION_ACTUAL_ADMIN,
  QUERY_USUARIOS_ADMIN,
} from '../../src/public/js/admin.js';
import {
  consultar,
  ErrorGraphQL,
  subirImagenAdmin,
} from '../../src/public/js/graphql.js';
import type { Rol, TipoProducto, UsuarioSesion, Variedad } from '../../src/tipos';

interface ProcesoSimulado extends EventEmitter {
  kill: ReturnType<typeof vi.fn>;
}

interface RegistroLimpieza {
  sids: string[];
  usuarioIds: number[];
  productoIds: number[];
  pedidoIds: number[];
  archivosUploads: string[];
}

function crearProcesoSimulado(): ProcesoSimulado {
  const emisor = new EventEmitter();
  const kill = vi.fn(() => true);
  return Object.assign(emisor, { kill });
}

function crearSesionDePrueba(
  registro: RegistroLimpieza,
  usuario: UsuarioSesion
): { sid: string; csrfToken: string } {
  const sid = crypto.randomBytes(32).toString('hex');
  const csrfToken = crypto.randomBytes(32).toString('hex');
  sesiones.set(sid, {
    usuario,
    creadaEn: Date.now(),
    expiraEn: Date.now() + TTL_SESION_MS,
    csrfToken,
  });
  registro.sids.push(sid);
  return { sid, csrfToken };
}

function crearFetchConAgente(cookieHeaderFijo?: string) {
  const agente = request.agent(app);
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    const metodo = (init?.method ?? 'GET').toUpperCase();
    const cabeceras = (init?.headers ?? {}) as Record<string, string>;

    let peticion = metodo === 'POST' ? agente.post(url) : agente.get(url);

    if (cookieHeaderFijo) {
      peticion = peticion.set('Cookie', cookieHeaderFijo);
    }

    for (const [clave, valor] of Object.entries(cabeceras)) {
      peticion = peticion.set(clave, valor);
    }

    const res = init?.body ? await peticion.send(String(init.body)) : await peticion;

    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: async () => res.body,
    } as Response;
  });
}

async function insertarUsuarioPrueba(
  registro: RegistroLimpieza,
  rol: Rol,
  nombre = 'Usuario HTTP 021'
): Promise<{ id: number; username: string; claveEfimera: string; nombre: string }> {
  const username = `test_021_http_${crypto.randomUUID().slice(0, 12)}`;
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
  const nombre = `test_021_http_${crypto.randomUUID()}`;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [nombre, datos.tipo, datos.variedad, 'Mediano', 18, datos.precioBase, 0, 'Producto HTTP 021']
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
    ['97', '__test_021_http__', datos.estado, total, datos.creadoEnIso]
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
  for (const sid of registro.sids) {
    sesiones.delete(sid);
  }
  registro.sids.length = 0;

  for (const nombreArchivo of registro.archivosUploads) {
    const ruta = path.join(config.uploadsDir, nombreArchivo);
    fs.rmSync(ruta, { force: true });
  }
  registro.archivosUploads.length = 0;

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

describe('021 — Nivel Integracion HTTP: activos estaticos de admin y operaciones GraphQL/REST via graphql.js', () => {
  const limpieza: RegistroLimpieza = {
    sids: [],
    usuarioIds: [],
    productoIds: [],
    pedidoIds: [],
    archivosUploads: [],
  };

  afterEach(async () => {
    reiniciarRateLimitLogin();
    spawnSimulado.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await limpiarTodo(limpieza);
  });

  it('CA-6: Express sirve GET /admin.html (module, 3 pestanas, enlace a barra, sin secciones retiradas ni contrasenas) y GET /js/admin.js con HTTP 200', async () => {
    const resHtml = await request(app).get('/admin.html');
    expect(resHtml.status).toBe(200);
    expect(resHtml.text).toContain('Cafetería Origen');
    expect(resHtml.text.toLowerCase()).toContain('panel de administración');
    expect(resHtml.text).toMatch(/<script\s+type="module"\s+src="\/js\/admin\.js"><\/script>/);
    expect(resHtml.text).not.toMatch(/<script(?![^>]*src="\/js\/admin\.js")/i);
    expect(resHtml.text).not.toMatch(/\sstyle=/i);
    expect(resHtml.text).not.toMatch(/\son[a-z]+\s*=/i);
    expect(resHtml.text).toContain('href="/barra.html"');

    const vistasTab = Array.from(resHtml.text.matchAll(/data-vista="([^"]+)"/g), (m) => m[1]);
    expect(vistasTab).toEqual(['usuarios', 'reportes', 'herramientas']);

    expect(resHtml.text).not.toContain('id="form-producto"');
    expect(resHtml.text).not.toContain('id="form-password"');
    expect(resHtml.text).not.toContain('id="btn-diagnostico"');
    expect(resHtml.text).not.toContain('id="tabla-pedidos"');
    expect(resHtml.text).not.toMatch(/usuarios de prueba/i);

    const resJs = await request(app).get('/js/admin.js');
    expect(resJs.status).toBe(200);
    expect(resJs.text).toContain('SesionActualAdmin');
    expect(resJs.text).toContain('ListarUsuariosAdmin');
    expect(resJs.text).toContain('CambiarRolAdmin');
    expect(resJs.text).toContain('ReportePorOrigenAdmin');
    expect(resJs.text).toContain('ProbarConexionAdmin');
    expect(resJs.text).toContain('subirImagenAdmin');
    expect(resJs.text).not.toMatch(/\bfetch\s*\(/);
    expect(resJs.text).not.toContain('/api/');
  });

  it(
    'CA-1: POST /graphql ejecuta LoginAdmin, SesionActualAdmin, ListarUsuariosAdmin, CambiarRolAdmin y LogoutAdmin mediante consultar() con cookie sid',
    async () => {
      const adminTmp = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin HTTP Flujo');
      const objetivo = await insertarUsuarioPrueba(limpieza, 'cliente', 'Cliente HTTP Flujo');

      vi.stubGlobal('fetch', crearFetchConAgente());

      // Sin sesión -> yo === null
      const sesionAntes = await consultar<{ yo: { id: string } | null }>(
        QUERY_SESION_ACTUAL_ADMIN
      );
      expect(sesionAntes.yo).toBeNull();

      // LoginAdmin emite cookie sid
      const loginResp = await consultar<{
        login: { id: string; usuario: string; rol: string };
      }>(MUTATION_LOGIN_ADMIN, {
        usuario: adminTmp.username,
        contrasena: adminTmp.claveEfimera,
      });
      expect(loginResp.login).toEqual({
        id: String(adminTmp.id),
        usuario: adminTmp.username,
        rol: 'ADMIN',
      });

      // SesionActualAdmin lee la cookie sid
      const sesionActiva = await consultar<{
        yo: { id: string; usuario: string; rol: string } | null;
      }>(QUERY_SESION_ACTUAL_ADMIN);
      expect(sesionActiva.yo).toEqual({
        id: String(adminTmp.id),
        usuario: adminTmp.username,
        rol: 'ADMIN',
      });

      // ListarUsuariosAdmin
      const lista = await consultar<{
        usuarios: Array<{ id: string; usuario: string; rol: string }>;
      }>(QUERY_USUARIOS_ADMIN);
      expect(
        lista.usuarios.find((u) => u.id === String(objetivo.id))
      ).toEqual({
        id: String(objetivo.id),
        usuario: objetivo.username,
        rol: 'CLIENTE',
      });

      // CambiarRolAdmin sobre otro usuario
      const rolActualizado = await consultar<{
        cambiarRol: { id: string; usuario: string; rol: string };
      }>(MUTATION_CAMBIAR_ROL_ADMIN, {
        usuarioId: String(objetivo.id),
        rol: 'MOZO',
      });
      expect(rolActualizado.cambiarRol).toEqual({
        id: String(objetivo.id),
        usuario: objetivo.username,
        rol: 'MOZO',
      });

      // LogoutAdmin invalida la sesión
      const logoutResp = await consultar<{ logout: boolean }>(MUTATION_LOGOUT_ADMIN);
      expect(logoutResp.logout).toBe(true);

      const sesionDespues = await consultar<{ yo: { id: string } | null }>(
        QUERY_SESION_ACTUAL_ADMIN
      );
      expect(sesionDespues.yo).toBeNull();
    },
    15_000
  );

  it('CA-1: POST /graphql ejecuta ReportePorOrigenAdmin y ProbarConexionAdmin mediante consultar() y rechaza entradas invalidas con BAD_USER_INPUT', async () => {
    const { sid } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const prodEtiopia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Etiopía',
      precioBase: 1800,
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodEtiopia,
      cantidad: 2,
      precioUnitario: 1800,
      estado: 'entregado',
      creadoEnIso: '2031-10-05T15:00:00-03:00',
    });

    vi.stubGlobal('fetch', crearFetchConAgente(`sid=${sid}`));

    const reporte = await consultar<{
      reportePorOrigen: Array<{ origen: string; unidades: number; facturado: number }>;
    }>(QUERY_REPORTE_POR_ORIGEN_ADMIN, {
      desde: '2031-10-05',
      hasta: '2031-10-05',
    });
    expect(reporte.reportePorOrigen).toEqual([
      { origen: 'Etiopía', unidades: 2, facturado: 3600 },
    ]);

    let errorFecha: unknown = null;
    try {
      await consultar(QUERY_REPORTE_POR_ORIGEN_ADMIN, { desde: '2026-02-30' });
    } catch (err: unknown) {
      errorFecha = err;
    }
    expect(errorFecha).toBeInstanceOf(ErrorGraphQL);
    if (errorFecha instanceof ErrorGraphQL) {
      expect(errorFecha.code).toBe('BAD_USER_INPUT');
      expect(errorFecha.message).toBe('La fecha indicada no existe en el calendario.');
    }

    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 0));
      return proc as unknown as ChildProcess;
    });

    const resConexion = await consultar<{ probarConexion: boolean }>(
      MUTATION_PROBAR_CONEXION_ADMIN,
      { host: '127.0.0.1' }
    );
    expect(resConexion.probarConexion).toBe(true);

    let errorHost: unknown = null;
    try {
      await consultar(MUTATION_PROBAR_CONEXION_ADMIN, { host: '127.0.0.1 && id' });
    } catch (err: unknown) {
      errorHost = err;
    }
    expect(errorHost).toBeInstanceOf(ErrorGraphQL);
    if (errorHost instanceof ErrorGraphQL) {
      expect(errorHost.code).toBe('BAD_USER_INPUT');
      expect(errorHost.message).toBe('El host indicado no está permitido.');
      expect(errorHost.message).not.toContain('&&');
      expect(errorHost.message).not.toContain('127.0.0.1');
    }
  });

  it(
    'CA-1: subirImagenAdmin via graphql.js sube un PNG valido a POST /api/admin/imagenes con sesion ADMIN y CSRF, y rechaza firma falsa con 400',
    async () => {
      const adminTmp = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin Upload 021');
      vi.stubGlobal('fetch', crearFetchConAgente());

      // Autenticación real mediante LoginAdmin
      const loginResp = await consultar<{ login: { rol: string } }>(MUTATION_LOGIN_ADMIN, {
        usuario: adminTmp.username,
        contrasena: adminTmp.claveEfimera,
      });
      expect(loginResp.login.rol).toBe('ADMIN');

      // Subida de PNG válido mediante subirImagenAdmin (gestiona GET /api/csrf-token + POST /api/admin/imagenes)
      const pngValido = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);
      const nombreValido = `test-021-png-${crypto.randomUUID()}.png`;
      limpieza.archivosUploads.push(nombreValido);

      const respuestaOk = await subirImagenAdmin({
        nombre: nombreValido,
        contenidoBase64: pngValido.toString('base64'),
      });

      expect(respuestaOk).toEqual({
        mensaje: 'Archivo subido.',
        url: `/uploads/${nombreValido}`,
        bytes: pngValido.length,
      });
      const rutaGuardada = path.join(config.uploadsDir, nombreValido);
      expect(fs.existsSync(rutaGuardada)).toBe(true);
      expect(fs.readFileSync(rutaGuardada)).toEqual(pngValido);

      // Subida de PNG con firma binaria falsa -> HTTP 400
      const nombreFalso = `test-021-fake-${crypto.randomUUID()}.png`;
      limpieza.archivosUploads.push(nombreFalso);

      let errorFirma: unknown = null;
      try {
        await subirImagenAdmin({
          nombre: nombreFalso,
          contenidoBase64: Buffer.from('<script>alert(1)</script>', 'utf8').toString('base64'),
        });
      } catch (err: unknown) {
        errorFirma = err;
      }

      expect(errorFirma).toBeInstanceOf(ErrorGraphQL);
      if (errorFirma instanceof ErrorGraphQL) {
        expect(errorFirma.status).toBe(400);
        expect(errorFirma.message).toBe(
          'El contenido del archivo no coincide con la extensión declarada.'
        );
      }
      expect(fs.existsSync(path.join(config.uploadsDir, nombreFalso))).toBe(false);
    },
    15_000
  );
});
