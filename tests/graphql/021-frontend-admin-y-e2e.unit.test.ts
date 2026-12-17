import fs from 'node:fs';
import path from 'node:path';
import { buildSchema, Kind, parse, specifiedRules, validate } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  limiteDeAlias,
  limiteDeCosto,
  limiteDeProfundidad,
  MAX_ALIAS_POR_OPERACION,
  MAX_COSTO_CONSULTA,
  MAX_PROFUNDIDAD_CONSULTA,
} from '../../src/graphql/seguridad';
import {
  construirVariablesReporte,
  esAdmin,
  extraerBase64DeDataUrl,
  HOSTS_PERMITIDOS_UI,
  MENSAJE_CONEXION_FALLIDA,
  MENSAJE_CONEXION_OK,
  MENSAJE_SIN_PERMISOS_ADMIN,
  MUTATION_CAMBIAR_ROL_ADMIN,
  MUTATION_LOGIN_ADMIN,
  MUTATION_LOGOUT_ADMIN,
  MUTATION_PROBAR_CONEXION_ADMIN,
  QUERY_REPORTE_POR_ORIGEN_ADMIN,
  QUERY_SESION_ACTUAL_ADMIN,
  QUERY_USUARIOS_ADMIN,
  ROLES_USUARIO,
} from '../../src/public/js/admin.js';

const RUTA_SCHEMA = path.join(__dirname, '../../src/graphql/schema.graphql');
const DIR_PUBLIC_JS = path.join(__dirname, '../../src/public/js');
const RUTA_ADMIN_HTML = path.join(__dirname, '../../src/public/admin.html');

const schema = buildSchema(fs.readFileSync(RUTA_SCHEMA, 'utf8'));

function enmascararComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(?<![:'"\w/])\/\/[^\n]*/g, '');
}

describe('021 — Nivel Unitario: operaciones de admin.js, helpers puros y auditoria estatica del frontend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('CA-1: las 7 operaciones de admin.js son nombradas, usan variables sin interpolacion, seleccion minima y cumplen limites AST', () => {
    const operacionesEsperadas = [
      {
        documento: QUERY_SESION_ACTUAL_ADMIN,
        tipo: 'query',
        nombre: 'SesionActualAdmin',
        variablesRequeridas: [] as readonly string[],
      },
      {
        documento: MUTATION_LOGIN_ADMIN,
        tipo: 'mutation',
        nombre: 'LoginAdmin',
        variablesRequeridas: ['$usuario: String!', '$contrasena: String!'] as readonly string[],
      },
      {
        documento: MUTATION_LOGOUT_ADMIN,
        tipo: 'mutation',
        nombre: 'LogoutAdmin',
        variablesRequeridas: [] as readonly string[],
      },
      {
        documento: QUERY_USUARIOS_ADMIN,
        tipo: 'query',
        nombre: 'ListarUsuariosAdmin',
        variablesRequeridas: [] as readonly string[],
      },
      {
        documento: MUTATION_CAMBIAR_ROL_ADMIN,
        tipo: 'mutation',
        nombre: 'CambiarRolAdmin',
        variablesRequeridas: ['$usuarioId: ID!', '$rol: Rol!'] as readonly string[],
      },
      {
        documento: QUERY_REPORTE_POR_ORIGEN_ADMIN,
        tipo: 'query',
        nombre: 'ReportePorOrigenAdmin',
        variablesRequeridas: ['$desde: String', '$hasta: String'] as readonly string[],
      },
      {
        documento: MUTATION_PROBAR_CONEXION_ADMIN,
        tipo: 'mutation',
        nombre: 'ProbarConexionAdmin',
        variablesRequeridas: ['$host: String!'] as readonly string[],
      },
    ] as const;

    const reglasSeguridad = [
      ...specifiedRules,
      limiteDeAlias(MAX_ALIAS_POR_OPERACION),
      limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA),
      limiteDeCosto(MAX_COSTO_CONSULTA),
    ];

    for (const op of operacionesEsperadas) {
      expect(op.documento).not.toContain('${');

      const ast = parse(op.documento);
      expect(ast.definitions).toHaveLength(1);
      const definicion = ast.definitions[0];
      expect(definicion?.kind).toBe(Kind.OPERATION_DEFINITION);
      if (definicion?.kind === Kind.OPERATION_DEFINITION) {
        expect(definicion.operation).toBe(op.tipo);
        expect(definicion.name?.value).toBe(op.nombre);
      }

      for (const variable of op.variablesRequeridas) {
        expect(op.documento).toContain(variable);
      }

      const errores = validate(schema, ast, reglasSeguridad);
      expect(errores).toHaveLength(0);
    }

    // Selección mínima en operaciones de usuarios y reporte (sin campos inexistentes ni sensibles)
    for (const docUsuario of [
      QUERY_SESION_ACTUAL_ADMIN,
      MUTATION_LOGIN_ADMIN,
      QUERY_USUARIOS_ADMIN,
      MUTATION_CAMBIAR_ROL_ADMIN,
    ]) {
      expect(docUsuario).toContain('id');
      expect(docUsuario).toContain('usuario');
      expect(docUsuario).toContain('rol');
      expect(docUsuario).not.toMatch(/\bnombre\b/);
      expect(docUsuario).not.toMatch(/\bpassword\b/);
    }

    expect(QUERY_REPORTE_POR_ORIGEN_ADMIN).toContain('origen');
    expect(QUERY_REPORTE_POR_ORIGEN_ADMIN).toContain('unidades');
    expect(QUERY_REPORTE_POR_ORIGEN_ADMIN).toContain('facturado');

    expect(ROLES_USUARIO).toEqual(['CLIENTE', 'MOZO', 'BARISTA', 'ADMIN']);
    expect(HOSTS_PERMITIDOS_UI).toEqual(['127.0.0.1', 'localhost', 'google.com', '8.8.8.8']);
    expect(MENSAJE_CONEXION_OK).toBe('Conexión exitosa.');
    expect(MENSAJE_CONEXION_FALLIDA).toBe('No se pudo establecer conexión con el host.');
    expect(MENSAJE_SIN_PERMISOS_ADMIN).toBe(
      'Necesitás rol de administración para acceder a este panel.'
    );
  });

  it('CA-4: esAdmin autoriza exclusivamente rol ADMIN y rechaza BARISTA, MOZO, CLIENTE o nulo', () => {
    expect(esAdmin('ADMIN')).toBe(true);
    expect(esAdmin('BARISTA')).toBe(false);
    expect(esAdmin('MOZO')).toBe(false);
    expect(esAdmin('CLIENTE')).toBe(false);
    expect(esAdmin('admin')).toBe(false);
    expect(esAdmin('')).toBe(false);
    expect(esAdmin(null)).toBe(false);
    expect(esAdmin(undefined)).toBe(false);
  });

  it('CA-5: construirVariablesReporte omite fechas vacias o con espacios y extraerBase64DeDataUrl extrae el contenido limpio', () => {
    expect(construirVariablesReporte()).toEqual({});
    expect(construirVariablesReporte({})).toEqual({});
    expect(construirVariablesReporte({ desde: '', hasta: '   ' })).toEqual({});
    expect(construirVariablesReporte({ desde: null, hasta: null })).toEqual({});

    const soloDesde = construirVariablesReporte({ desde: ' 2026-05-01 ', hasta: '   ' });
    expect(soloDesde).toEqual({ desde: '2026-05-01' });
    expect('hasta' in soloDesde).toBe(false);

    const soloHasta = construirVariablesReporte({ desde: '', hasta: ' 2026-05-31 ' });
    expect(soloHasta).toEqual({ hasta: '2026-05-31' });
    expect('desde' in soloHasta).toBe(false);

    expect(
      construirVariablesReporte({ desde: '2026-05-01', hasta: '2026-05-31' })
    ).toEqual({
      desde: '2026-05-01',
      hasta: '2026-05-31',
    });

    expect(extraerBase64DeDataUrl('data:image/png;base64,iVBORw0KGgo=')).toBe('iVBORw0KGgo=');
    expect(extraerBase64DeDataUrl('data:image/jpeg;base64,QUJD,DEF')).toBe('QUJD,DEF');
    expect(extraerBase64DeDataUrl('data:image/png;base64,')).toBe('');
  });

  it('CA-6: graphql.js es el unico archivo de src/public/js con fetch y /api/ y ningun modulo usa innerHTML, outerHTML, document.write, alert, confirm ni exec', () => {
    const archivosJs = fs
      .readdirSync(DIR_PUBLIC_JS)
      .filter((nombre) => nombre.endsWith('.js'))
      .sort();

    expect(archivosJs).toEqual(['admin.js', 'app.js', 'barra.js', 'graphql.js']);

    for (const archivo of archivosJs) {
      const ruta = path.join(DIR_PUBLIC_JS, archivo);
      const codigo = enmascararComentarios(fs.readFileSync(ruta, 'utf8'));

      if (archivo === 'graphql.js') {
        expect(codigo).toMatch(/\bfetch\s*\(/);
        expect(codigo).toContain('/api/');
      } else {
        expect(codigo, `${archivo} no debe invocar fetch`).not.toMatch(/\bfetch\s*\(/);
        expect(codigo, `${archivo} no debe referenciar /api/`).not.toContain('/api/');
      }

      expect(codigo, `${archivo} no debe usar innerHTML`).not.toMatch(/\binnerHTML\b/);
      expect(codigo, `${archivo} no debe usar outerHTML`).not.toMatch(/\bouterHTML\b/);
      expect(codigo, `${archivo} no debe usar document.write`).not.toMatch(/\bdocument\.write\b/);
      expect(codigo, `${archivo} no debe usar alert(`).not.toMatch(/\balert\s*\(/);
      expect(codigo, `${archivo} no debe usar confirm(`).not.toMatch(/\bconfirm\s*\(/);
      expect(codigo, `${archivo} no debe usar exec(`).not.toMatch(/\bexec\s*\(/);
    }
  });

  it('CA-6: admin.html carga js/admin.js como module sin inline JS/CSS/eventos, conserva marca y excluye secciones retiradas y contrasenas de prueba', () => {
    const htmlAdmin = fs.readFileSync(RUTA_ADMIN_HTML, 'utf8');

    // Marca y compatibilidad
    expect(htmlAdmin).toContain('Cafetería Origen');
    expect(htmlAdmin.toLowerCase()).toContain('panel de administración');

    // Módulo ES y cero inline JS/CSS/eventos
    expect(htmlAdmin).toMatch(/<script\s+type="module"\s+src="\/js\/admin\.js"><\/script>/);
    expect(htmlAdmin).not.toMatch(/<script(?![^>]*src="\/js\/admin\.js")/i);
    expect(htmlAdmin).not.toMatch(/\sstyle=/i);
    expect(htmlAdmin).not.toMatch(/\son[a-z]+\s*=/i);

    // Navegación con enlace a /barra.html
    expect(htmlAdmin).toMatch(/<nav[^>]*class="[^"]*\bnav\b[^"]*"[^>]*>/i);
    expect(htmlAdmin).toContain('href="/barra.html"');

    // Tres vistas raíz ocultas inicialmente
    for (const vistaId of ['vista-login', 'vista-sin-permisos', 'vista-panel']) {
      const patronOculto = new RegExp(
        `<section[^>]*(?:id="${vistaId}"[^>]*\\bhidden\\b|\\bhidden\\b[^>]*id="${vistaId}")[^>]*>`,
        'i'
      );
      expect(htmlAdmin, `#${vistaId} debe iniciar con hidden`).toMatch(patronOculto);
    }
    expect(htmlAdmin).toContain('id="btn-logout-sin-permiso"');

    // Exactamente 3 pestañas: usuarios, reportes, herramientas
    const vistasTab = Array.from(htmlAdmin.matchAll(/data-vista="([^"]+)"/g), (m) => m[1]);
    expect(vistasTab).toEqual(['usuarios', 'reportes', 'herramientas']);

    // Controles requeridos de las 3 secciones
    for (const idRequerido of [
      'usuarios-feedback',
      'tabla-usuarios',
      'form-reporte',
      'reporte-desde',
      'reporte-hasta',
      'tabla-ventas',
      'reporte-feedback',
      'form-conexion',
      'conexion-host',
      'hosts-permitidos',
      'salida-conexion',
      'form-upload',
      'archivo-subida',
      'upload-feedback',
    ]) {
      expect(htmlAdmin).toContain(`id="${idRequerido}"`);
    }

    for (const hostPermitido of ['127.0.0.1', 'localhost', 'google.com', '8.8.8.8']) {
      expect(htmlAdmin).toContain(hostPermitido);
    }

    // Secciones retiradas excluidas
    for (const idRetirado of [
      'form-producto',
      'tabla-productos',
      'form-password',
      'nueva-password',
      'btn-diagnostico',
      'salida-diagnostico',
      'tabla-pedidos',
      'tabla-ultimos',
      'kpis-reportes',
    ]) {
      expect(htmlAdmin).not.toContain(`id="${idRetirado}"`);
    }
    expect(htmlAdmin).not.toContain('id="kpis"');

    // Sin bloque de usuarios y contraseñas de prueba
    expect(htmlAdmin).not.toMatch(/usuarios de prueba/i);
    expect(htmlAdmin).not.toMatch(/\badmin\s*\/\s*admin\b/i);
    expect(htmlAdmin).not.toMatch(/\bvalentina\s*\//i);
    expect(htmlAdmin).not.toMatch(/\bbarista\s*\//i);
    expect(htmlAdmin).not.toMatch(/\bmozo\s*\//i);
  });
});
