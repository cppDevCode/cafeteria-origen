/**
 * Controles generales de seguridad migrados desde `tests/seguridad.test.ts` (CA-2).
 *
 * NOTA TDD: Estos 4 tests son tests de regresión que verifican controles ya vigentes
 * del TP4 (privilegios mínimos de BD, contraseñas hasheadas con bcrypt, ausencia de
 * innerHTML en el cliente y cabeceras de seguridad HTTP), por lo que pasan desde la
 * fase roja de la rama `019`.
 */

import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import app from '../../src/app';
import * as db from '../../src/db';
import { inicializarBase } from '../../src/inicializar';

describe('019 — Controles generales de seguridad migrados de TP4 (CA-2)', () => {
  beforeAll(async () => {
    await inicializarBase();
  }, 30_000);

  it('CA-2: la aplicacion NO se conecta con un superusuario de la base', async () => {
    const { rows } = await db.query<{ usuario: string; es_superusuario: boolean }>(
      `SELECT current_user AS usuario,
              (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS es_superusuario`
    );

    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows[0]?.es_superusuario,
      `La aplicación se conecta como "${rows[0]?.usuario}", que es superusuario: usá el usuario origen_app con permisos reducidos (mínimos privilegios).`
    ).toBe(false);
  });

  it('CA-2: las contrasenas NO se guardan en texto plano', async () => {
    const { rows } = await db.query<{ username: string; password: string }>(
      'SELECT username, password FROM usuarios'
    );

    expect(rows.length).toBeGreaterThan(0);

    const enClaro = rows.filter(
      (u) => typeof u.password !== 'string' || !/^\$2[aby]\$\d{2}\$/.test(u.password)
    );

    expect(
      enClaro.length,
      `Contraseñas sin hashear: ${enClaro.map((u) => u.username).join(', ')}. ` +
        'Usá bcryptjs (bcrypt.hash / bcrypt.compare).'
    ).toBe(0);
  });

  it('CA-2: el cliente NO inserta datos con innerHTML', () => {
    const dir = path.join(__dirname, '..', '..', 'src', 'public', 'js');
    const archivos = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));

    expect(archivos.length).toBeGreaterThan(0);

    const conInnerHtml: string[] = [];
    for (const archivo of archivos) {
      const contenido = fs.readFileSync(path.join(dir, archivo), 'utf8');
      // Si el grupo usa una librería sanitizadora (DOMPurify), se acepta.
      if (/DOMPurify/i.test(contenido)) continue;
      if (/\.innerHTML\s*=/.test(contenido)) {
        conInnerHtml.push(`src/public/js/${archivo}`);
      }
    }

    expect(
      conInnerHtml,
      `Estos archivos siguen inyectando con innerHTML: ${conInnerHtml.join(', ')}. Usá textContent o document.createElement.`
    ).toEqual([]);
  });

  it('CA-2: el sitio envia cabeceras de seguridad', async () => {
    const res = await request(app).get('/');
    const headers = res.headers;

    const csp =
      typeof headers['content-security-policy'] === 'string'
        ? headers['content-security-policy']
        : '';
    const contentTypeOptions =
      typeof headers['x-content-type-options'] === 'string'
        ? headers['x-content-type-options']
        : '';
    const frameOptions =
      typeof headers['x-frame-options'] === 'string' ? headers['x-frame-options'] : '';
    const referrerPolicy =
      typeof headers['referrer-policy'] === 'string' ? headers['referrer-policy'] : '';

    expect(
      Boolean(csp),
      'Falta la cabecera Content-Security-Policy (probá helmet con contentSecurityPolicy).'
    ).toBe(true);
    expect(
      /nosniff/i.test(contentTypeOptions),
      'Falta X-Content-Type-Options: nosniff.'
    ).toBe(true);
    expect(
      Boolean(frameOptions) || /frame-ancestors/i.test(csp),
      'Falta la protección contra clickjacking (X-Frame-Options o frame-ancestors).'
    ).toBe(true);
    expect(Boolean(referrerPolicy), 'Falta la cabecera Referrer-Policy.').toBe(true);
  });
});
