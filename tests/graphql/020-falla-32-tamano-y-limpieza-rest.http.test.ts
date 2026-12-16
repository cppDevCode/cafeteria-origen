import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import request from 'supertest';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import config from '../../src/config';
import * as db from '../../src/db';
import { reiniciarRateLimitLogin } from '../../src/graphql/rate-limit';
import {
  MENSAJE_CONTENIDO_JSON_REQUERIDO,
  MENSAJE_CSRF_BLOQUEADO,
} from '../../src/graphql/seguridad';
import { inicializarBase } from '../../src/inicializar';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
import type { UsuarioSesion } from '../../src/tipos';

const MAX_BYTES_BODY_GRAPHQL = 100 * 1024;
const MENSAJE_TAMANO_EXCEDIDO_GRAPHQL =
  'La solicitud supera el tamaño máximo permitido de 100 KB.';
const MENSAJE_TAMANO_EXCEDIDO_GENERAL =
  'La solicitud supera el tamaño máximo permitido.';

const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type MetodoHttp = 'get' | 'post' | 'put' | 'patch' | 'delete';

interface RutaRestEliminada {
  readonly metodo: MetodoHttp;
  readonly ruta: string;
  readonly cuerpo?: Readonly<Record<string, unknown>>;
}

interface RegistroLimpieza {
  readonly sids: string[];
  readonly archivosUploads: string[];
}

function crearSesionDePrueba(
  registro: RegistroLimpieza,
  usuario: UsuarioSesion
): { readonly sid: string; readonly csrfToken: string } {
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

function construirBodyGraphQLExacto(tamanoBytesObjetivo: number): string {
  const prefijo = '{"query":"query ConsultaBordeTamano { productos(limit: 2) { id nombre }';
  const sufijo = ' }"}';
  const bytesBase = Buffer.byteLength(prefijo + sufijo, 'utf8');
  const relleno = tamanoBytesObjetivo - bytesBase;
  if (relleno < 0) {
    throw new Error(
      `El tamaño objetivo (${tamanoBytesObjetivo}) es menor que el mínimo (${bytesBase}).`
    );
  }
  return `${prefijo}${' '.repeat(relleno)}${sufijo}`;
}

function construirPngValido(tamanoBytes: number): Buffer {
  const buffer = Buffer.alloc(tamanoBytes, 0x41);
  FIRMA_PNG.copy(buffer, 0);
  return buffer;
}

function limpiarRecursos(registro: RegistroLimpieza): void {
  for (const sid of registro.sids) {
    sesiones.delete(sid);
  }
  registro.sids.length = 0;

  for (const nombreArchivo of registro.archivosUploads) {
    fs.rmSync(path.join(config.uploadsDir, nombreArchivo), { force: true });
  }
  registro.archivosUploads.length = 0;
}

async function enviarPeticionRest(
  ruta: RutaRestEliminada,
  opciones: { readonly sid?: string; readonly csrfToken?: string } = {}
): Promise<request.Response> {
  let peticion = request(app)[ruta.metodo](ruta.ruta);
  if (opciones.sid) {
    peticion = peticion.set('Cookie', `sid=${opciones.sid}`);
  }
  if (opciones.csrfToken) {
    peticion = peticion.set('X-CSRF-Token', opciones.csrfToken);
  }
  if (ruta.cuerpo) {
    peticion = peticion.set('Content-Type', 'application/json').send(ruta.cuerpo);
  }
  return peticion;
}

describe('020 — Nivel Integración HTTP: Falla #32 (límite 100 KB), limpieza REST y /api/admin/imagenes', () => {
  const limpieza: RegistroLimpieza = {
    sids: [],
    archivosUploads: [],
  };

  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  afterEach(() => {
    vi.restoreAllMocks();
    limpiarRecursos(limpieza);
    reiniciarRateLimitLogin();
  });

  it('CA-1: POST /graphql rechaza body JSON mayor a 100 KB con HTTP 413 BAD_REQUEST en castellano sin invocar Apollo ni tocar la base', async () => {
    const espiaDb = vi.spyOn(db, 'query');
    const marcador = '<script>alert("falla32")</script>';
    const relleno = ' '.repeat(120 * 1024);
    const cuerpoGrande = JSON.stringify({
      query: `query ConsultaGigante { productos(limit: 1) { id }${relleno} }`,
      variables: { marcador },
    });
    expect(Buffer.byteLength(cuerpoGrande, 'utf8')).toBeGreaterThan(MAX_BYTES_BODY_GRAPHQL);

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send(cuerpoGrande);

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      data: null,
      errors: [
        {
          message: MENSAJE_TAMANO_EXCEDIDO_GRAPHQL,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });
    expect(espiaDb).not.toHaveBeenCalled();

    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain(marcador);
    expect(texto).not.toContain('<script>');
    expect(texto).not.toContain('request entity too large');
    expect(texto).not.toContain('PayloadTooLargeError');
    expect(texto).not.toContain('stacktrace');
  });

  it('CA-4: POST /graphql acepta consulta legitima de exactamente 102400 bytes y consulta grande menor a 100 KB con HTTP 200 y data', async () => {
    const cuerpoExacto = construirBodyGraphQLExacto(MAX_BYTES_BODY_GRAPHQL);
    expect(Buffer.byteLength(cuerpoExacto, 'utf8')).toBe(102400);

    const resExacto = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send(cuerpoExacto);

    expect(resExacto.status).toBe(200);
    expect(resExacto.body.errors).toBeUndefined();
    expect(Array.isArray(resExacto.body.data?.productos)).toBe(true);
    expect(resExacto.body.data.productos).toHaveLength(2);

    const cuerpoGrandeMenor = construirBodyGraphQLExacto(60 * 1024);
    expect(Buffer.byteLength(cuerpoGrandeMenor, 'utf8')).toBeLessThan(MAX_BYTES_BODY_GRAPHQL);

    const resGrandeMenor = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send(cuerpoGrandeMenor);

    expect(resGrandeMenor.status).toBe(200);
    expect(resGrandeMenor.body.errors).toBeUndefined();
    expect(Array.isArray(resGrandeMenor.body.data?.productos)).toBe(true);
    expect(resGrandeMenor.body.data.productos).toHaveLength(2);
  });

  it('CA-4: POST /graphql rechaza body JSON de exactamente 102401 bytes con HTTP 413 BAD_REQUEST sin invocar Apollo', async () => {
    const espiaDb = vi.spyOn(db, 'query');
    const cuerpoExcedido = construirBodyGraphQLExacto(MAX_BYTES_BODY_GRAPHQL + 1);
    expect(Buffer.byteLength(cuerpoExcedido, 'utf8')).toBe(102401);

    const res = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send(cuerpoExcedido);

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      data: null,
      errors: [
        {
          message: MENSAJE_TAMANO_EXCEDIDO_GRAPHQL,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });
    expect(espiaDb).not.toHaveBeenCalled();

    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain('request entity too large');
    expect(texto).not.toContain('stacktrace');
  });

  it('CA-4: POST /graphql rechaza body comprimido con gzip que descomprimido supera 100 KB con HTTP 413 BAD_REQUEST', async () => {
    const espiaDb = vi.spyOn(db, 'query');
    const cuerpoSinComprimir = construirBodyGraphQLExacto(200 * 1024);
    expect(Buffer.byteLength(cuerpoSinComprimir, 'utf8')).toBeGreaterThan(MAX_BYTES_BODY_GRAPHQL);

    const cuerpoComprimido = zlib.gzipSync(Buffer.from(cuerpoSinComprimir, 'utf8'));
    expect(cuerpoComprimido.byteLength).toBeLessThan(MAX_BYTES_BODY_GRAPHQL);

    const peticionGzip = request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip');
    peticionGzip.write(cuerpoComprimido);
    const res = await peticionGzip;

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      data: null,
      errors: [
        {
          message: MENSAJE_TAMANO_EXCEDIDO_GRAPHQL,
          extensions: { code: 'BAD_REQUEST' },
        },
      ],
    });
    expect(espiaDb).not.toHaveBeenCalled();

    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain('request entity too large');
    expect(texto).not.toContain('stacktrace');
  });

  it('CA-4: POST /graphql rechaza Content-Type distinto de application/json mayor a 100 KB con HTTP 400 BAD_REQUEST antes de parsear', async () => {
    const espiaDb = vi.spyOn(db, 'query');
    const cuerpoGrande = construirBodyGraphQLExacto(120 * 1024);
    expect(Buffer.byteLength(cuerpoGrande, 'utf8')).toBeGreaterThan(MAX_BYTES_BODY_GRAPHQL);

    const resTextoPlano = await request(app)
      .post('/graphql')
      .set('Content-Type', 'text/plain')
      .send(cuerpoGrande);

    const resFormulario = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`query=${'a'.repeat(120 * 1024)}`);

    const resSinContentType = await request(app)
      .post('/graphql')
      .send(cuerpoGrande)
      .unset('Content-Type');

    for (const res of [resTextoPlano, resFormulario, resSinContentType]) {
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        data: null,
        errors: [
          {
            message: MENSAJE_CSRF_BLOQUEADO,
            extensions: { code: 'BAD_REQUEST' },
          },
        ],
      });
    }

    const resXml = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/xml')
      .send(`<query>${'a'.repeat(120 * 1024)}</query>`);

    const resTextoConPreflight = await request(app)
      .post('/graphql')
      .set('Content-Type', 'text/plain')
      .set('Apollo-Require-Preflight', 'true')
      .send(cuerpoGrande);

    for (const res of [resXml, resTextoConPreflight]) {
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        data: null,
        errors: [
          {
            message: MENSAJE_CONTENIDO_JSON_REQUERIDO,
            extensions: { code: 'BAD_REQUEST' },
          },
        ],
      });
    }

    expect(espiaDb).not.toHaveBeenCalled();
  });

  it(
    'CA-2: las rutas REST eliminadas de productos, pedidos, auth, reportes, comentarios y admin responden 404 Ruta no encontrada con cualquier metodo y sesion',
    async () => {
      const sesionAdmin = crearSesionDePrueba(limpieza, {
        id: 1,
        username: 'admin',
        rol: 'admin',
        nombre: 'Administración',
      });

      const rutasEliminadas: readonly RutaRestEliminada[] = [
        { metodo: 'get', ruta: '/api/productos' },
        { metodo: 'get', ruta: '/api/productos/variedades' },
        { metodo: 'get', ruta: '/api/productos/1' },
        { metodo: 'get', ruta: '/api/pedidos' },
        { metodo: 'post', ruta: '/api/pedidos', cuerpo: { mesa: '1', items: [] } },
        { metodo: 'get', ruta: '/api/pedidos/1' },
        { metodo: 'patch', ruta: '/api/pedidos/1/estado', cuerpo: { estado: 'listo' } },
        { metodo: 'post', ruta: '/api/auth/login', cuerpo: { username: 'admin', password: 'x' } },
        { metodo: 'post', ruta: '/api/auth/logout' },
        { metodo: 'get', ruta: '/api/auth/yo' },
        { metodo: 'get', ruta: '/api/reportes/facturacion' },
        { metodo: 'get', ruta: '/api/reportes/cantidad-vendida' },
        { metodo: 'get', ruta: '/api/reportes/mas-vendido' },
        { metodo: 'get', ruta: '/api/reportes/ticket-promedio' },
        { metodo: 'get', ruta: '/api/reportes/ventas-por-variedad' },
        { metodo: 'get', ruta: '/api/comentarios' },
        { metodo: 'post', ruta: '/api/comentarios', cuerpo: { texto: 'hola', calificacion: 5 } },
        { metodo: 'delete', ruta: '/api/comentarios/1' },
        { metodo: 'get', ruta: '/api/admin/usuarios' },
        { metodo: 'put', ruta: '/api/admin/usuarios/1', cuerpo: { rol: 'cliente' } },
        { metodo: 'post', ruta: '/api/admin/productos', cuerpo: { nombre: 'test' } },
        { metodo: 'put', ruta: '/api/admin/productos/1', cuerpo: { nombre: 'test' } },
        { metodo: 'delete', ruta: '/api/admin/productos/1' },
        { metodo: 'post', ruta: '/api/admin/cambiar-contrasena', cuerpo: { nueva: 'abc' } },
        { metodo: 'post', ruta: '/api/admin/probar-conexion', cuerpo: { host: '127.0.0.1' } },
        {
          metodo: 'post',
          ruta: '/api/admin/subir-archivo',
          cuerpo: { nombre: 'a.png', contenidoBase64: 'AA==' },
        },
      ];

      const contextos: ReadonlyArray<{ readonly sid?: string; readonly csrfToken?: string }> = [
        {},
        { sid: sesionAdmin.sid },
        { sid: sesionAdmin.sid, csrfToken: sesionAdmin.csrfToken },
      ];

      for (const ruta of rutasEliminadas) {
        for (const contexto of contextos) {
          const res = await enviarPeticionRest(ruta, contexto);

          expect(
            res.status,
            `${ruta.metodo.toUpperCase()} ${ruta.ruta} devolvió ${res.status} en lugar de 404`
          ).toBe(404);
          expect(res.body).toEqual({ error: 'Ruta no encontrada' });

          const texto = JSON.stringify(res.body);
          expect(texto).not.toContain(config.sessionSecret);
          expect(texto).not.toContain(config.db.password);
          expect(texto).not.toContain(config.credencialesPorDefecto.password);
          expect(texto).not.toContain('process.env');
          expect(texto).not.toContain('stacktrace');
        }
      }
    },
    15_000
  );

  it('CA-2: GET /api/_diagnostico responde 404 Ruta no encontrada sin exponer secretos ni process.env', async () => {
    const sesionAdmin = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const respuestas = [
      await request(app).get('/api/_diagnostico'),
      await request(app).get('/api/_diagnostico').set('Cookie', `sid=${sesionAdmin.sid}`),
    ];

    for (const res of respuestas) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Ruta no encontrada' });

      const texto = JSON.stringify(res.body);
      expect(texto).not.toContain(config.sessionSecret);
      expect(texto).not.toContain(config.db.password);
      expect(texto).not.toContain(config.credencialesPorDefecto.password);
      expect(texto).not.toContain('SESSION_SECRET');
      expect(texto).not.toContain('DB_PASSWORD');
      expect(texto).not.toContain('ADMIN_PASSWORD');
      expect(texto).not.toContain('process.env');
    }
  });

  it('CA-5: POST /graphql, GET /api/salud, GET /api/csrf-token y GET /admin.html permanecen operativos', async () => {
    const resGraphQL = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json')
      .send({ query: 'query VerificarOperatividad020 { __typename yo { id } }' });

    expect(resGraphQL.status).toBe(200);
    expect(resGraphQL.body.errors).toBeUndefined();
    expect(resGraphQL.body.data).toEqual({
      __typename: 'Query',
      yo: null,
    });

    const resSalud = await request(app).get('/api/salud');
    expect(resSalud.status).toBe(200);
    expect(resSalud.body.ok).toBe(true);
    expect(resSalud.body.servicio).toBe('cafeteria-origen');

    const resCsrf = await request(app).get('/api/csrf-token');
    expect(resCsrf.status).toBe(200);
    expect(typeof resCsrf.body.csrfToken).toBe('string');
    expect(resCsrf.body.csrfToken.trim().length).toBeGreaterThan(0);

    const resAdminHtml = await request(app).get('/admin.html');
    expect(resAdminHtml.status).toBe(200);
    expect(resAdminHtml.headers['content-type']).toMatch(/text\/html/i);
    expect(resAdminHtml.text).toContain('Cafetería Origen');
    expect(resAdminHtml.text).toContain('panel de administración');
  });

  it('CA-5: POST /api/admin/imagenes rechaza sin token CSRF, con token invalido o con Origin no permitido con HTTP 403 y acepta con token valido', async () => {
    const { sid, csrfToken } = crearSesionDePrueba(limpieza, {
      id: 1,
      username: 'admin',
      rol: 'admin',
      nombre: 'Administración',
    });

    const pngValido = construirPngValido(16);
    const base64Valido = pngValido.toString('base64');

    const nombreSinToken = `test-020-sin-csrf-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreSinToken);
    const resSinToken = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .send({ nombre: nombreSinToken, contenidoBase64: base64Valido });

    expect(resSinToken.status).toBe(403);
    expect(resSinToken.body).toEqual({ error: 'Token CSRF inválido' });
    expect(fs.existsSync(path.join(config.uploadsDir, nombreSinToken))).toBe(false);

    const nombreTokenInvalido = `test-020-csrf-malo-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreTokenInvalido);
    const resTokenInvalido = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', 'token-invalido-020')
      .send({ nombre: nombreTokenInvalido, contenidoBase64: base64Valido });

    expect(resTokenInvalido.status).toBe(403);
    expect(resTokenInvalido.body).toEqual({ error: 'Token CSRF inválido' });
    expect(fs.existsSync(path.join(config.uploadsDir, nombreTokenInvalido))).toBe(false);

    const nombreOrigenInvalido = `test-020-origin-malo-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreOrigenInvalido);
    const resOrigenInvalido = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .set('Origin', 'https://sitio-malicioso.example')
      .send({ nombre: nombreOrigenInvalido, contenidoBase64: base64Valido });

    expect(resOrigenInvalido.status).toBe(403);
    expect(resOrigenInvalido.body).toEqual({ error: 'Origen no permitido' });
    expect(fs.existsSync(path.join(config.uploadsDir, nombreOrigenInvalido))).toBe(false);

    const nombreValido = `test-020-csrf-ok-${crypto.randomUUID()}.png`;
    limpieza.archivosUploads.push(nombreValido);
    const resValido = await request(app)
      .post('/api/admin/imagenes')
      .set('Cookie', `sid=${sid}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ nombre: nombreValido, contenidoBase64: base64Valido });

    expect(resValido.status).toBe(200);
    expect(resValido.body).toEqual({
      mensaje: 'Archivo subido.',
      url: `/uploads/${nombreValido}`,
      bytes: pngValido.length,
    });
    const rutaGuardada = path.join(config.uploadsDir, nombreValido);
    expect(fs.existsSync(rutaGuardada)).toBe(true);
    expect(fs.readFileSync(rutaGuardada).equals(pngValido)).toBe(true);
  });

  it(
    'CA-6: POST /api/admin/imagenes acepta una imagen PNG valida mayor a 1 MB y menor a 5 MB con HTTP 200 tras retirar los parsers globales',
    async () => {
      const { sid, csrfToken } = crearSesionDePrueba(limpieza, {
        id: 1,
        username: 'admin',
        rol: 'admin',
        nombre: 'Administración',
      });

      const tamanoPng = 1_200_000;
      const pngGrande = construirPngValido(tamanoPng);
      expect(pngGrande.length).toBeGreaterThan(1024 * 1024);
      expect(pngGrande.length).toBeLessThan(5 * 1024 * 1024);

      const nombreArchivo = `test-020-mayor-1mb-${crypto.randomUUID()}.png`;
      limpieza.archivosUploads.push(nombreArchivo);

      const res = await request(app)
        .post('/api/admin/imagenes')
        .set('Cookie', `sid=${sid}`)
        .set('X-CSRF-Token', csrfToken)
        .send({
          nombre: nombreArchivo,
          contenidoBase64: pngGrande.toString('base64'),
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        mensaje: 'Archivo subido.',
        url: `/uploads/${nombreArchivo}`,
        bytes: pngGrande.length,
      });

      const rutaGuardada = path.join(config.uploadsDir, nombreArchivo);
      expect(fs.existsSync(rutaGuardada)).toBe(true);
      expect(fs.readFileSync(rutaGuardada).equals(pngGrande)).toBe(true);
    },
    15_000
  );

  it(
    'CA-6: POST /api/admin/imagenes rechaza payloads mayores a 8 MB con HTTP 413 en castellano y bloquea sin CSRF o sin rol ADMIN antes de parsear',
    async () => {
      const sesionAdmin = crearSesionDePrueba(limpieza, {
        id: 1,
        username: 'admin',
        rol: 'admin',
        nombre: 'Administración',
      });
      const sesionCliente = crearSesionDePrueba(limpieza, {
        id: 40,
        username: 'cliente_020',
        rol: 'cliente',
        nombre: 'Cliente 020',
      });

      // 1) ADMIN con CSRF válido enviando > 8 MB -> HTTP 413 en castellano sin stacktrace
      const nombreMayor8MB = `test-020-mayor-8mb-${crypto.randomUUID()}.png`;
      limpieza.archivosUploads.push(nombreMayor8MB);
      const payloadMayor8MB = JSON.stringify({
        nombre: nombreMayor8MB,
        contenidoBase64: 'A'.repeat(8_600_000),
      });
      expect(Buffer.byteLength(payloadMayor8MB, 'utf8')).toBeGreaterThan(8 * 1024 * 1024);

      const resMayor8MB = await request(app)
        .post('/api/admin/imagenes')
        .set('Cookie', `sid=${sesionAdmin.sid}`)
        .set('X-CSRF-Token', sesionAdmin.csrfToken)
        .set('Content-Type', 'application/json')
        .send(payloadMayor8MB);

      expect(resMayor8MB.status).toBe(413);
      expect(resMayor8MB.body).toEqual({
        error: MENSAJE_TAMANO_EXCEDIDO_GENERAL,
      });
      const texto413 = JSON.stringify(resMayor8MB.body);
      expect(texto413).not.toContain('request entity too large');
      expect(texto413).not.toContain('PayloadTooLargeError');
      expect(texto413).not.toContain('stacktrace');
      expect(fs.existsSync(path.join(config.uploadsDir, nombreMayor8MB))).toBe(false);

      // 2) Cuerpo > 1 MB sin CSRF, sin sesión y con rol cliente -> 403 / 401 antes de parsear 8 MB
      const nombreBloqueado = `test-020-bloqueado-preparse-${crypto.randomUUID()}.png`;
      limpieza.archivosUploads.push(nombreBloqueado);
      const payloadMayor1MB = JSON.stringify({
        nombre: nombreBloqueado,
        contenidoBase64: 'A'.repeat(1_500_000),
      });
      expect(Buffer.byteLength(payloadMayor1MB, 'utf8')).toBeGreaterThan(1024 * 1024);

      const resSinCsrf = await request(app)
        .post('/api/admin/imagenes')
        .set('Cookie', `sid=${sesionAdmin.sid}`)
        .set('Content-Type', 'application/json')
        .send(payloadMayor1MB);

      expect(resSinCsrf.status).toBe(403);
      expect(resSinCsrf.body).toEqual({ error: 'Token CSRF inválido' });

      const agenteAnonimo = request.agent(app);
      const resCsrfAnonimo = await agenteAnonimo.get('/api/csrf-token');
      expect(resCsrfAnonimo.status).toBe(200);
      const tokenAnonimo: string = resCsrfAnonimo.body.csrfToken;

      const resAnonimo = await agenteAnonimo
        .post('/api/admin/imagenes')
        .set('X-CSRF-Token', tokenAnonimo)
        .set('Content-Type', 'application/json')
        .send(payloadMayor1MB);

      expect(resAnonimo.status).toBe(401);
      expect(resAnonimo.body).toEqual({ error: 'Necesitás iniciar sesión.' });

      const resCliente = await request(app)
        .post('/api/admin/imagenes')
        .set('Cookie', `sid=${sesionCliente.sid}`)
        .set('X-CSRF-Token', sesionCliente.csrfToken)
        .set('Content-Type', 'application/json')
        .send(payloadMayor1MB);

      expect(resCliente.status).toBe(403);
      expect(resCliente.body).toEqual({ error: 'No tenés permisos para esta operación.' });
      expect(fs.existsSync(path.join(config.uploadsDir, nombreBloqueado))).toBe(false);
    },
    15_000
  );
});
