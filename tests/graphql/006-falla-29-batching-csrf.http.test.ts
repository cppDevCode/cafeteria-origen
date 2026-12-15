import crypto from 'crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { reiniciarRateLimitLogin } from '../../src/graphql/rate-limit';
import {
  MENSAJE_BATCHING_DESHABILITADO,
  MENSAJE_CONTENIDO_JSON_REQUERIDO,
  MENSAJE_CSRF_BLOQUEADO,
} from '../../src/graphql/seguridad';
import { sesiones, TTL_SESION_MS } from '../../src/middleware/sesion';
import * as usuariosService from '../../src/services/usuarios.service';

function crearSesionActiva(rol: 'admin' | 'cliente' = 'admin'): string {
  const sid = crypto.randomBytes(32).toString('hex');
  sesiones.set(sid, {
    usuario: {
      id: 1,
      username: rol === 'admin' ? 'admin' : 'cliente_csrf',
      rol,
      nombre: rol === 'admin' ? 'Administración' : 'Cliente CSRF',
    },
    creadaEn: Date.now(),
    expiraEn: Date.now() + TTL_SESION_MS,
  });
  return sid;
}

describe('006 — Nivel Integración HTTP: Falla #29 (Batching HTTP) y Falla #8 TP4 (CSRF en POST/GET /graphql)', () => {
  beforeEach(() => {
    sesiones.clear();
    reiniciarRateLimitLogin();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sesiones.clear();
    reiniciarRateLimitLogin();
  });

  it('CA-1: POST /graphql rechaza lotes JSON de 2, 10, 500 o 0 operaciones con HTTP 400 BAD_USER_INPUT sin ejecutar resolvers', async () => {
    const sid = crearSesionActiva('admin');
    const espiaAutenticar = vi.spyOn(usuariosService, 'autenticar');

    const lotes: ReadonlyArray<ReadonlyArray<{ readonly query: string }>> = [
      [
        { query: 'mutation Cerrar { logout }' },
        { query: 'mutation Probar { login(usuario: "admin", contrasena: "mal") { id } }' },
      ],
      Array.from({ length: 10 }, () => ({ query: '{ __typename }' })),
      Array.from({ length: 500 }, () => ({ query: '{ __typename }' })),
      [],
    ];

    for (const lote of lotes) {
      const res = await request(app)
        .post('/graphql')
        .set('Content-Type', 'application/json')
        .set('Cookie', `sid=${sid}`)
        .send([...lote]);

      expect(res.status).toBe(400);
      expect(res.body.data).toBeNull();
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].extensions.code).toBe('BAD_USER_INPUT');
      expect(res.body.errors[0].message).toBe(MENSAJE_BATCHING_DESHABILITADO);

      const cuerpoTexto = JSON.stringify(res.body);
      expect(cuerpoTexto).not.toContain('Operation batching');
      expect(cuerpoTexto).not.toContain('stacktrace');
    }

    expect(sesiones.has(sid)).toBe(true);
    expect(espiaAutenticar).not.toHaveBeenCalled();
  });

  it('CA-2: POST /graphql rechaza mutaciones con sesion sid activa cuando llegan con text/plain, form-urlencoded, multipart o sin Content-Type sin responder HTTP 500', async () => {
    const sid = crearSesionActiva('admin');
    const antesRes = await db.query<{ total: string }>('SELECT COUNT(*)::text AS total FROM comentarios');
    const totalAntes = Number(antesRes.rows[0]?.total ?? '0');

    const resTextoLogout = await request(app)
      .post('/graphql')
      .set('Cookie', `sid=${sid}`)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify({ query: 'mutation CsrfTextoLogout { logout }' }));

    const resTextoResena = await request(app)
      .post('/graphql')
      .set('Cookie', `sid=${sid}`)
      .set('Content-Type', 'text/plain; charset=utf-8')
      .send(
        JSON.stringify({
          query: 'mutation CsrfResena { crearResena(texto: "CSRF", puntaje: 5) { id } }',
        })
      );

    const resFormulario = await request(app)
      .post('/graphql')
      .set('Cookie', `sid=${sid}`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send('query=mutation+%7B+logout+%7D');

    const cuerpoMultipart = [
      '------BoundaryCsrf006',
      'Content-Disposition: form-data; name="operations"',
      '',
      '{"query":"mutation { logout }"}',
      '------BoundaryCsrf006--',
      '',
    ].join('\r\n');
    const resMultipart = await request(app)
      .post('/graphql')
      .set('Cookie', `sid=${sid}`)
      .set('Content-Type', 'multipart/form-data; boundary=----BoundaryCsrf006')
      .send(cuerpoMultipart);

    const resSinContentType = await request(app)
      .post('/graphql')
      .set('Cookie', `sid=${sid}`)
      .send(JSON.stringify({ query: 'mutation CsrfSinHeader { logout }' }))
      .unset('Content-Type');

    for (const res of [
      resTextoLogout,
      resTextoResena,
      resFormulario,
      resMultipart,
      resSinContentType,
    ]) {
      expect(res.status).toBe(400);
      expect(res.status).not.toBe(500);
      expect(res.body.data).toBeNull();
      expect(res.body.errors).toBeDefined();
      expect(res.body.errors[0].extensions.code).toBe('BAD_REQUEST');
      expect(res.body.errors[0].message).toBe(MENSAJE_CSRF_BLOQUEADO);

      const texto = JSON.stringify(res.body);
      expect(texto).not.toContain('req.body');
      expect(texto).not.toContain('Apollo');
      expect(texto).not.toContain('stacktrace');
    }

    expect(sesiones.has(sid)).toBe(true);
    const despuesRes = await db.query<{ total: string }>('SELECT COUNT(*)::text AS total FROM comentarios');
    expect(Number(despuesRes.rows[0]?.total ?? '0')).toBe(totalAntes);
  });

  it('CA-3: GET /graphql con query sin cabecera de preflight es bloqueado por csrfPrevention con HTTP 400 BAD_REQUEST', async () => {
    const sid = crearSesionActiva('cliente');

    const res = await request(app)
      .get('/graphql')
      .set('Cookie', `sid=${sid}`)
      .set('Accept', 'application/json')
      .query({ query: 'query LecturaSinPreflight { yo { id usuario } }' });

    expect(res.status).toBe(400);
    expect(res.body.data).toBeUndefined();
    expect(res.body.errors).toBeDefined();
    expect(res.body.errors[0].extensions.code).toBe('BAD_REQUEST');
    expect(res.body.errors[0].message).toBe(MENSAJE_CSRF_BLOQUEADO);

    const texto = JSON.stringify(res.body);
    expect(texto).not.toContain('Cross-Site Request Forgery');
    expect(texto).not.toContain('stacktrace');
  });

  it('CA-5: POST /graphql con application/json y GET con Apollo-Require-Preflight responden 200; POST text/plain con preflight responde 400 sin HTTP 500', async () => {
    const resPost = await request(app)
      .post('/graphql')
      .set('Content-Type', 'application/json; charset=utf-8')
      .send({ query: 'query OperacionLegitima { __typename yo { id } }' });

    expect(resPost.status).toBe(200);
    expect(resPost.body.errors).toBeUndefined();
    expect(resPost.body.data).toEqual({
      __typename: 'Query',
      yo: null,
    });

    const resGetPreflight = await request(app)
      .get('/graphql')
      .set('Apollo-Require-Preflight', 'true')
      .query({ query: 'query LecturaConPreflight { __typename yo { id } }' });

    expect(resGetPreflight.status).toBe(200);
    expect(resGetPreflight.body.errors).toBeUndefined();
    expect(resGetPreflight.body.data).toEqual({
      __typename: 'Query',
      yo: null,
    });

    const resGetOperationName = await request(app)
      .get('/graphql')
      .set('X-Apollo-Operation-Name', 'LecturaConOperacion')
      .query({ query: 'query LecturaConOperacion { __typename yo { id } }' });

    expect(resGetOperationName.status).toBe(200);
    expect(resGetOperationName.body.errors).toBeUndefined();
    expect(resGetOperationName.body.data).toEqual({
      __typename: 'Query',
      yo: null,
    });

    const resPostTextoConPreflight = await request(app)
      .post('/graphql')
      .set('Content-Type', 'text/plain')
      .set('Apollo-Require-Preflight', 'true')
      .send('{"query":"{ __typename }"}');

    expect(resPostTextoConPreflight.status).toBe(400);
    expect(resPostTextoConPreflight.status).not.toBe(500);
    expect(resPostTextoConPreflight.body.data).toBeNull();
    expect(resPostTextoConPreflight.body.errors).toBeDefined();
    expect(resPostTextoConPreflight.body.errors[0].extensions.code).toBe('BAD_REQUEST');
    expect(resPostTextoConPreflight.body.errors[0].message).toBe(MENSAJE_CONTENIDO_JSON_REQUERIDO);
    expect(JSON.stringify(resPostTextoConPreflight.body)).not.toContain('req.body');
    expect(JSON.stringify(resPostTextoConPreflight.body)).not.toContain('stacktrace');
  });
});
