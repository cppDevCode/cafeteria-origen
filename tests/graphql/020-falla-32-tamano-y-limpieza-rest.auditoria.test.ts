import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const RAIZ = path.resolve(__dirname, '..', '..');

const RUTAS_REST_ELIMINADAS: readonly string[] = [
  'auth.routes.ts',
  'productos.routes.ts',
  'pedidos.routes.ts',
  'reportes.routes.ts',
  'comentarios.routes.ts',
  'debug.routes.ts',
];

interface ResultadoEjecucion {
  readonly codigoSalida: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function ejecutarCheckSecurity(timeoutMs: number): Promise<ResultadoEjecucion> {
  const rutaScript = path.join(RAIZ, 'scripts', 'check-security.ts');
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', rutaScript],
      {
        cwd: RAIZ,
        shell: false,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          const codigo = typeof error.code === 'number' ? error.code : null;
          if (codigo !== null) {
            resolve({ codigoSalida: codigo, stdout, stderr });
            return;
          }
          reject(error);
          return;
        }
        resolve({ codigoSalida: 0, stdout, stderr });
      }
    );
  });
}

function extraerRutasDeControles(contenidoScript: string): string[] {
  const rutas: string[] = [];
  const regexBloqueArchivos = /archivos\s*:\s*\[([^\]]*)\]/g;
  const regexCadena = /['"]([^'"]+)['"]/g;

  for (const coincidencia of contenidoScript.matchAll(regexBloqueArchivos)) {
    const bloque = coincidencia[1] ?? '';
    for (const cadena of bloque.matchAll(regexCadena)) {
      if (cadena[1]) {
        rutas.push(cadena[1]);
      }
    }
  }

  return rutas;
}

describe('020 — Auditoría de Limpieza REST y check:security (CA-2 y CA-3)', () => {
  it('CA-2: en src/routes/ solo permanece admin.routes.ts y no existen las seis rutas REST eliminadas', () => {
    const dirRutas = path.join(RAIZ, 'src', 'routes');
    const archivos = fs.readdirSync(dirRutas).sort();

    expect(archivos).toEqual(['admin.routes.ts']);

    for (const archivoEliminado of RUTAS_REST_ELIMINADAS) {
      expect(
        fs.existsSync(path.join(dirRutas, archivoEliminado)),
        `No debería existir src/routes/${archivoEliminado}`
      ).toBe(false);
    }
  });

  it('CA-3: scripts/check-security.ts audita src/graphql/, src/services/ y src/routes/admin.routes.ts sin apuntar a rutas REST eliminadas', () => {
    const rutaScript = path.join(RAIZ, 'scripts', 'check-security.ts');
    const contenido = fs.readFileSync(rutaScript, 'utf8');
    const rutasAuditadas = extraerRutasDeControles(contenido);

    expect(rutasAuditadas.length).toBeGreaterThan(0);

    for (const archivoEliminado of RUTAS_REST_ELIMINADAS) {
      const rutaRelativa = `src/routes/${archivoEliminado}`;
      expect(
        rutasAuditadas,
        `scripts/check-security.ts todavía apunta a la ruta eliminada ${rutaRelativa}`
      ).not.toContain(rutaRelativa);
    }

    expect(
      rutasAuditadas.some((r) => r === 'src/graphql' || r.startsWith('src/graphql/')),
      'scripts/check-security.ts debe auditar archivos de src/graphql/'
    ).toBe(true);
    expect(
      rutasAuditadas.some((r) => r === 'src/services' || r.startsWith('src/services/')),
      'scripts/check-security.ts debe auditar archivos de src/services/'
    ).toBe(true);
    expect(rutasAuditadas).toContain('src/services/conexion.service.ts');
    expect(rutasAuditadas).toContain('src/routes/admin.routes.ts');
  });

  it(
    'CA-3: npm run check:security aprueba 37/37 controles criticos con salida 0 y 0 avisos nuevos',
    async () => {
      const contenidoPkg = JSON.parse(
        fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8')
      ) as { scripts?: Record<string, string> };
      expect(contenidoPkg.scripts?.['check:security']).toBe(
        'node --import tsx scripts/check-security.ts'
      );

      const resultado = await ejecutarCheckSecurity(20_000);

      expect(resultado.codigoSalida, resultado.stderr || resultado.stdout).toBe(0);
      expect(resultado.stdout).toContain('Todos los controles críticos están cubiertos (37/37).');
      expect(resultado.stdout).not.toContain('✘');
      expect(resultado.stdout).not.toContain('control(es) recomendado(s) pendientes');
      expect(resultado.stdout).not.toMatch(/^\s*○\s+/m);
    },
    25_000
  );
});
