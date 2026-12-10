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
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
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

interface ReporteOrigenRespuesta {
  origen: string;
  unidades: number;
  facturado: number;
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

async function insertarUsuarioPrueba(
  registro: RegistroLimpieza,
  rol: Rol,
  nombre = 'Usuario HTTP 017'
): Promise<{ id: number; username: string; passwordHash: string; nombre: string }> {
  const username = `test_017_http_${crypto.randomUUID().slice(0, 12)}`;
  const passwordHash = await bcrypt.hash('Clave_Http_017!', 12);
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
  registro: RegistroLimpieza,
  datos: {
    tipo: TipoProducto;
    variedad: Variedad | string | null;
    precioBase: number;
  }
): Promise<number> {
  const nombre = `test_017_http_${crypto.randomUUID()}`;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [nombre, datos.tipo, datos.variedad, 'Mediano', 18, datos.precioBase, 0, 'Producto HTTP 017']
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
    ['99', '__test_017_http__', datos.estado, total, datos.creadoEnIso]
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

function esReporteOrigenRespuesta(valor: unknown): valor is ReporteOrigenRespuesta {
  if (typeof valor !== 'object' || valor === null) return false;
  const reg = valor as Record<string, unknown>;
  return (
    typeof reg.origen === 'string' &&
    typeof reg.unidades === 'number' &&
    typeof reg.facturado === 'number'
  );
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

describe('017 — Nivel Integración HTTP: POST /api/admin/imagenes y POST /graphql de administracion', () => {
  const limpieza: RegistroLimpieza = {
    sids: [],
    usuarioIds: [],
    productoIds: [],
    pedidoIds: [],
    archivosUploads: [],
  };

  afterEach(async () => {
    vi.useRealTimers();
    spawnSimulado.mockReset();
    vi.restoreAllMocks();
    await limpiarTodo(limpieza);
  });

  it('CA-4: POST /api/admin/imagenes permite a un ADMIN subir imagen valida con magic bytes y devuelve url', async () => {
    const { sid, csrfToken } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const pngValido = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const nombreUnico = `test-017-valido-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreUnico);

    const res = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        nombre: nombreUnico,
        contenidoBase64: pngValido.toString('base64'),
      });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      mensaje: 'Archivo subido.',
      url: `/uploads/${nombreUnico}`,
      bytes: pngValido.length,
    });

    const rutaGuardada = path.join(config.uploadsDir, nombreUnico);
    expect(fs.existsSync(rutaGuardada)).toBe(true);
    expect(fs.readFileSync(rutaGuardada)).toEqual(pngValido);
  });

  it('CA-4: POST /api/admin/imagenes rechaza anonimo con 401 y rol cliente con 403', async () => {
    const pngValido = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const nombreAnonimo = `test-017-anon-${crypto.randomUUID()}.png`;
    const nombreCliente = `test-017-cli-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreAnonimo, nombreCliente);

    // Anónimo con token CSRF temporal válido -> llega a requiereSesion y recibe 401
    const agenteAnonimo = request.agent(app);
    const resCsrfAnonimo = await agenteAnonimo.get('/api/csrf-token');
    expect(resCsrfAnonimo.status).toBe(200);
    const tokenAnonimo: string = resCsrfAnonimo.body.csrfToken;

    const resAnonimo = await agenteAnonimo
      .post('/api/admin/imagenes')
      .set('X-CSRF-Token', tokenAnonimo)
      .send({
        nombre: nombreAnonimo,
        contenidoBase64: pngValido.toString('base64'),
      });

    expect(resAnonimo.status).toBe(401);
    expect(resAnonimo.body.error).toBe('Necesitás iniciar sesión.');
    expect(fs.existsSync(path.join(config.uploadsDir, nombreAnonimo))).toBe(false);

    // Cliente autenticado con token CSRF válido -> llega a requiereRol('admin') y recibe 403
    const { sid: sidCliente, csrfToken: csrfCliente } = crearSesionDePrueba(limpieza, {
      id: 40,
      username: 'cliente_prueba',
      rol: 'cliente',
      nombre: 'Cliente',
    });

    const resCliente = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sidCliente}`)
      .set('X-CSRF-Token', csrfCliente)
      .send({
        nombre: nombreCliente,
        contenidoBase64: pngValido.toString('base64'),
      });

    expect(resCliente.status).toBe(403);
    expect(resCliente.body.error).toBe('No tenés permisos para esta operación.');
    expect(fs.existsSync(path.join(config.uploadsDir, nombreCliente))).toBe(false);
  });

  it('CA-4: POST /api/admin/imagenes rechaza firma binaria incongruente con la extension con 400 sin reflejar el nombre', async () => {
    const { sid, csrfToken } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const nombreFalso = `fake-017-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreFalso);
    const contenidoMalicioso = Buffer.from('<script>alert(1)</script>', 'utf8').toString('base64');

    const res = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        nombre: nombreFalso,
        contenidoBase64: contenidoMalicioso,
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe(
      'El contenido del archivo no coincide con la extensión declarada.'
    );
    expect(res.body.error).not.toContain(nombreFalso);
    expect(res.body.error).not.toContain('<script>');
    expect(fs.existsSync(path.join(config.uploadsDir, nombreFalso))).toBe(false);
  });

  it('CA-4: POST /api/admin/imagenes rechaza path traversal, extension prohibida y Base64 invalido con 400', async () => {
    const { sid, csrfToken } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const pngValidoBase64 = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
    ]).toString('base64');

    const nombreTraversal = `../../evil-017-${crypto.randomUUID()}.png`;
    const resTraversal = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        nombre: nombreTraversal,
        contenidoBase64: pngValidoBase64,
      });

    expect(resTraversal.status).toBe(400);
    expect(resTraversal.body.error).toBe('Nombre de archivo inválido.');
    expect(resTraversal.body.error).not.toContain(nombreTraversal);

    const nombreHtml = `prueba-017-${crypto.randomUUID()}.html`;
    limpieza.archivosUploads.push(nombreHtml);
    const resExtension = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        nombre: nombreHtml,
        contenidoBase64: Buffer.from('<h1>hola</h1>', 'utf8').toString('base64'),
      });

    expect(resExtension.status).toBe(400);
    expect(resExtension.body.error).toBe('Extensión no permitida.');
    expect(resExtension.body.error).not.toContain(nombreHtml);
    expect(fs.existsSync(path.join(config.uploadsDir, nombreHtml))).toBe(false);

    const nombreBase64Invalido = `roto-017-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreBase64Invalido);
    const resBase64 = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        nombre: nombreBase64Invalido,
        contenidoBase64: '!!!base64-invalido!!!',
      });

    expect(resBase64.status).toBe(400);
    expect(resBase64.body.error).toBe('Contenido Base64 inválido.');
    expect(resBase64.body.error).not.toContain(nombreBase64Invalido);
    expect(fs.existsSync(path.join(config.uploadsDir, nombreBase64Invalido))).toBe(false);
  });

  it('CA-1: POST /graphql rechaza operaciones de administracion con UNAUTHENTICATED sin cookie sid y con FORBIDDEN sin rol ADMIN', async () => {
    const operaciones = [
      { query: QUERY_USUARIOS },
      { query: QUERY_REPORTE_POR_ORIGEN, variables: { desde: 'fecha-mala' } },
      { query: MUTACION_CAMBIAR_ROL, variables: { usuarioId: 'abc', rol: 'ADMIN' } },
      { query: MUTACION_PROBAR_CONEXION, variables: { host: '127.0.0.1; whoami' } },
    ];

    for (const op of operaciones) {
      const resAnon = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .send(op);

      expect(resAnon.body.errors).toBeDefined();
      expect(resAnon.body.errors[0].extensions.code).toBe('UNAUTHENTICATED');
      expect(resAnon.body.errors[0].message).toBe(
        'Necesitás iniciar sesión para realizar esta operación.'
      );
    }

    const rolesNoAdmin: readonly Rol[] = ['cliente', 'barista', 'mozo'];
    for (const rol of rolesNoAdmin) {
      const { sid } = crearSesionDePrueba(limpieza, {
        id: 60,
        username: `http_${rol}`,
        rol,
        nombre: `HTTP ${rol}`,
      });

      for (const op of operaciones) {
        const resNoAdmin = await request(app)
          .post('/graphql')
          .set('Content-Type', 'application/json')
          .set('Cookie', `sid=${sid}`)
          .send(op);

        expect(resNoAdmin.body.errors).toBeDefined();
        expect(resNoAdmin.body.errors[0].extensions.code).toBe('FORBIDDEN');
        expect(resNoAdmin.body.errors[0].message).toBe(
          'No tenés permisos para realizar esta operación.'
        );
      }
    }

    expect(spawnSimulado).not.toHaveBeenCalled();
  });

  it('CA-2: POST /graphql cambiarRol con usuarioId propio del ADMIN responde BAD_USER_INPUT', async () => {
    const adminCreado = await insertarUsuarioPrueba(limpieza, 'admin', 'Admin AutoRol HTTP');
    const { sid } = crearSesionDePrueba(limpieza, {
      id: adminCreado.id,
      username: adminCreado.username,
      rol: 'admin',
      nombre: adminCreado.nombre,
    });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: String(adminCreado.id), rol: 'CLIENTE' },
      });

    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(res.body.errors[0].message).toBe('No podés modificar tu propio rol.');

    const { rows } = await db.query<{ rol: string }>('SELECT rol FROM usuarios WHERE id = $1', [
      adminCreado.id,
    ]);
    expect(rows[0]?.rol).toBe('admin');
  });

  it('CA-3: POST /graphql probarConexion con inyeccion de comandos responde BAD_USER_INPUT sin reflejar el host', async () => {
    const { sid } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const hostsInyeccion = ['127.0.0.1; whoami', '127.0.0.1 && id', 'evil.com'];
    for (const host of hostsInyeccion) {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .set('Cookie', `sid=${sid}`)
        .send({
          query: MUTACION_PROBAR_CONEXION,
          variables: { host },
        });

      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
      expect(res.body.errors[0].message).toBe('El host indicado no está permitido.');
      expect(res.body.errors[0].message).not.toContain(host);
    }

    expect(spawnSimulado).not.toHaveBeenCalled();
  });

  it('CA-5: POST /graphql Query.usuarios devuelve listado sin hash de contrasena para ADMIN', async () => {
    const usuarioPrueba = await insertarUsuarioPrueba(limpieza, 'mozo', 'Mozo Listado HTTP');
    const { sid } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({ query: QUERY_USUARIOS });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(Array.isArray(res.body.data.usuarios)).toBe(true);

    const usuariosRespuesta: Array<Record<string, unknown>> = res.body.data.usuarios;
    const ids = usuariosRespuesta.map((u) => Number(u.id));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));

    const encontrado = usuariosRespuesta.find((u) => u.id === String(usuarioPrueba.id));
    expect(encontrado).toEqual({
      id: String(usuarioPrueba.id),
      usuario: usuarioPrueba.username,
      rol: 'MOZO',
    });

    const cuerpoTexto = JSON.stringify(res.body);
    expect(cuerpoTexto).not.toContain('password');
    expect(cuerpoTexto).not.toContain(usuarioPrueba.passwordHash);
    expect(cuerpoTexto).not.toContain('$2');
  });

  it('CA-6: POST /graphql cambiarRol persiste el nuevo rol sin alterar username, nombre ni password', async () => {
    const objetivo = await insertarUsuarioPrueba(limpieza, 'cliente', 'Cliente Objetivo HTTP');
    const adminId = objetivo.id === 1 ? 2 : 1;
    const { sid } = crearSesionDePrueba(limpieza, {
      id: adminId,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_CAMBIAR_ROL,
        variables: { usuarioId: String(objetivo.id), rol: 'BARISTA' },
      });

    expect(res.status).toBe(200);
    expect(res.body.errors).toBeUndefined();
    expect(res.body.data.cambiarRol).toEqual({
      id: String(objetivo.id),
      usuario: objetivo.username,
      rol: 'BARISTA',
    });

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
      rol: 'barista',
      nombre: objetivo.nombre,
    });
  });

  it('CA-7: POST /graphql Query.reportePorOrigen devuelve totales enteros por origen ordenados alfabeticamente', async () => {
    const { sid } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const consultarReporte = async (): Promise<ReporteOrigenRespuesta[]> => {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .set('Cookie', `sid=${sid}`)
        .send({ query: QUERY_REPORTE_POR_ORIGEN });

      expect(res.status).toBe(200);
      expect(res.body.errors).toBeUndefined();
      const filas: unknown = res.body.data?.reportePorOrigen;
      expect(Array.isArray(filas)).toBe(true);
      if (!Array.isArray(filas)) {
        throw new Error('Se esperaba un arreglo en reportePorOrigen.');
      }
      return filas.filter(esReporteOrigenRespuesta);
    };

    const antes = await consultarReporte();
    const mapaAntes = new Map(antes.map((f) => [f.origen, f]));

    const prodEtiopia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Etiopía',
      precioBase: 1700,
    });
    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1050,
    });
    const prodPasteleria = await insertarProductoPrueba(limpieza, {
      tipo: 'pasteleria',
      variedad: null,
      precioBase: 800,
    });

    await insertarPedidoConItem(limpieza, {
      productoId: prodEtiopia,
      cantidad: 2,
      precioUnitario: 1700,
      estado: 'entregado',
      creadoEnIso: '2031-09-12T10:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 5,
      precioUnitario: 1050,
      estado: 'entregado',
      creadoEnIso: '2031-09-12T11:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodPasteleria,
      cantidad: 4,
      precioUnitario: 800,
      estado: 'entregado',
      creadoEnIso: '2031-09-12T11:30:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 8,
      precioUnitario: 1050,
      estado: 'CANCELADO',
      creadoEnIso: '2031-09-12T12:00:00-03:00',
    });

    const despues = await consultarReporte();
    const mapaDespues = new Map(despues.map((f) => [f.origen, f]));
    const origenes = despues.map((f) => f.origen);

    expect(origenes.indexOf('Brasil')).toBeGreaterThanOrEqual(0);
    expect(origenes.indexOf('Etiopía')).toBeGreaterThan(origenes.indexOf('Brasil'));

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

    expect(delta('Brasil')).toEqual({ unidades: 5, facturado: 5250 });
    expect(delta('Etiopía')).toEqual({ unidades: 2, facturado: 3400 });
  });

  it('CA-8: POST /graphql Query.reportePorOrigen respeta bordes en -03:00 y rechaza rango o fecha inexistente con BAD_USER_INPUT', async () => {
    const { sid } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1200,
    });
    const prodColombia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Colombia',
      precioBase: 1600,
    });

    // 23:30 Argentina del 2031-06-15 (= 2031-06-16T02:30:00.000Z)
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 3,
      precioUnitario: 1200,
      estado: 'entregado',
      creadoEnIso: '2031-06-15T23:30:00-03:00',
    });
    // 00:00 Argentina del 2031-06-16 (= 2031-06-16T03:00:00.000Z)
    await insertarPedidoConItem(limpieza, {
      productoId: prodColombia,
      cantidad: 1,
      precioUnitario: 1600,
      estado: 'entregado',
      creadoEnIso: '2031-06-16T00:00:00-03:00',
    });

    const resDia15 = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: '2031-06-15', hasta: '2031-06-15' },
      });

    expect(resDia15.status).toBe(200);
    expect(resDia15.body.errors).toBeUndefined();
    expect(resDia15.body.data.reportePorOrigen).toEqual([
      { origen: 'Brasil', unidades: 3, facturado: 3600 },
    ]);

    const resDia16 = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: '2031-06-16', hasta: '2031-06-16' },
      });

    expect(resDia16.status).toBe(200);
    expect(resDia16.body.errors).toBeUndefined();
    expect(resDia16.body.data.reportePorOrigen).toEqual([
      { origen: 'Colombia', unidades: 1, facturado: 1600 },
    ]);

    const resFechaInexistente = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: '2026-02-30' },
      });

    expect(resFechaInexistente.body.errors).toBeDefined();
    expect(resFechaInexistente.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resFechaInexistente.body.errors[0].message).toBe(
      'La fecha indicada no existe en el calendario.'
    );
    expect(resFechaInexistente.body.errors[0].message).not.toContain('2026-02-30');

    const resRangoInvertido = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: QUERY_REPORTE_POR_ORIGEN,
        variables: { desde: '2031-06-20', hasta: '2031-06-10' },
      });

    expect(resRangoInvertido.body.errors).toBeDefined();
    expect(resRangoInvertido.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
    expect(resRangoInvertido.body.errors[0].message).toBe(
      "La fecha 'desde' no puede ser posterior a la fecha 'hasta'."
    );
  });

  it('CA-9: POST /graphql probarConexion devuelve booleano segun el resultado del ejecutor simulado', async () => {
    const { sid } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 0));
      return proc as unknown as ChildProcess;
    });

    const resTrue = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: '127.0.0.1' },
      });

    expect(resTrue.status).toBe(200);
    expect(resTrue.body.errors).toBeUndefined();
    expect(resTrue.body.data.probarConexion).toBe(true);
    expect(spawnSimulado).toHaveBeenCalledWith('ping', ['-c', '3', '127.0.0.1'], {
      shell: false,
    });

    spawnSimulado.mockImplementationOnce(() => {
      const proc = crearProcesoSimulado();
      queueMicrotask(() => proc.emit('close', 1));
      return proc as unknown as ChildProcess;
    });

    const resFalse = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Cookie', `sid=${sid}`)
      .send({
        query: MUTACION_PROBAR_CONEXION,
        variables: { host: '8.8.8.8' },
      });

    expect(resFalse.status).toBe(200);
    expect(resFalse.body.errors).toBeUndefined();
    expect(resFalse.body.data.probarConexion).toBe(false);
  });
});
