import fs from 'fs';
import path from 'path';
import { buildSchema, Kind, parse, specifiedRules, validate } from 'graphql';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import {
  esEntornoTest,
  limiteDeAlias,
  limiteDeCosto,
  limiteDeProfundidad,
  MAX_ALIAS_POR_OPERACION,
  MAX_COSTO_CONSULTA,
  MAX_PROFUNDIDAD_CONSULTA,
} from '../../src/graphql/seguridad';
import {
  formatearDestinoPedido,
  INTERVALO_REFRESCO_MS,
  MUTATION_CAMBIAR_ESTADO_PEDIDO,
  obtenerSiguienteEstado,
  puedeOperarBarra,
  puedeVerBarra,
  QUERY_COLA_DE_LA_BARRA,
} from '../../src/public/js/barra.js';
import {
  resetearEntornoTest,
  sembrarEntornoTest,
} from '../../src/services/test-entorno.service';

const RUTA_SCHEMA = path.join(__dirname, '../../src/graphql/schema.graphql');
const RUTA_GRAPHQL_JS = path.join(__dirname, '../../src/public/js/graphql.js');
const RUTA_BARRA_JS = path.join(__dirname, '../../src/public/js/barra.js');
const RUTA_BARRA_HTML = path.join(__dirname, '../../src/public/barra.html');
const RUTA_TEST_SERVICE = path.join(
  __dirname,
  '../../src/services/test-entorno.service.ts'
);

const schema = buildSchema(fs.readFileSync(RUTA_SCHEMA, 'utf8'));

function enmascararComentarios(codigo: string): string {
  return codigo
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(?<![:'"\w/])\/\/[^\n]*/g, '');
}

describe('007 — Nivel Unitario: barra.js/barra.html, consulta ColaDeLaBarra y servicio de entorno test', () => {
  const entornoInicial = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = entornoInicial;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await sembrarEntornoTest().catch(() => false);
  }, 30_000);

  it('CA-3: esEntornoTest identifica estrictamente NODE_ENV=test y rechaza development o production', () => {
    expect(esEntornoTest('test')).toBe(true);
    expect(esEntornoTest('development')).toBe(false);
    expect(esEntornoTest('production')).toBe(false);
    expect(esEntornoTest('')).toBe(false);

    process.env.NODE_ENV = 'test';
    expect(esEntornoTest()).toBe(true);

    process.env.NODE_ENV = 'development';
    expect(esEntornoTest()).toBe(false);

    process.env.NODE_ENV = 'production';
    expect(esEntornoTest()).toBe(false);
  });

  it(
    'CA-3: resetearEntornoTest y sembrarEntornoTest dejan 5 usuarios, 18 productos activos, 10 mesas id=numero y 0 pedidos usando SQL parametrizado',
    async () => {
      const codigoServicio = enmascararComentarios(
        fs.readFileSync(RUTA_TEST_SERVICE, 'utf8')
      );
      expect(codigoServicio).not.toMatch(/\bTRUNCATE\b/i);
      expect(codigoServicio).not.toMatch(/\bALTER\s+SEQUENCE\b/i);
      expect(codigoServicio).not.toMatch(/`[^`]*\$\{/);

      const espiaDb = vi.spyOn(db, 'query');

      const reseteado = await resetearEntornoTest();
      expect(reseteado).toBe(true);

      const usuariosTrasReset = await db.query<{ count: string | number }>(
        'SELECT COUNT(*) AS count FROM usuarios'
      );
      const productosTrasReset = await db.query<{ count: string | number }>(
        'SELECT COUNT(*) AS count FROM productos'
      );
      const mesasTrasReset = await db.query<{ count: string | number }>(
        'SELECT COUNT(*) AS count FROM mesas'
      );
      const pedidosTrasReset = await db.query<{ count: string | number }>(
        'SELECT COUNT(*) AS count FROM pedidos'
      );
      expect(Number(usuariosTrasReset.rows[0]?.count)).toBe(0);
      expect(Number(productosTrasReset.rows[0]?.count)).toBe(0);
      expect(Number(mesasTrasReset.rows[0]?.count)).toBe(0);
      expect(Number(pedidosTrasReset.rows[0]?.count)).toBe(0);

      const sembrado1 = await sembrarEntornoTest();
      expect(sembrado1).toBe(true);

      // Idempotencia al sembrar una segunda vez sin resetear
      const sembrado2 = await sembrarEntornoTest();
      expect(sembrado2).toBe(true);

      const { rows: usuarios } = await db.query<{ username: string; rol: string }>(
        'SELECT username, rol FROM usuarios ORDER BY username ASC'
      );
      const { rows: productos } = await db.query<{ activo: boolean }>(
        'SELECT activo FROM productos'
      );
      const { rows: mesas } = await db.query<{ id: number; numero: number }>(
        'SELECT id, numero FROM mesas ORDER BY numero ASC'
      );
      const { rows: pedidos } = await db.query<{ id: number }>('SELECT id FROM pedidos');

      expect(usuarios).toHaveLength(5);
      expect(productos).toHaveLength(18);
      expect(productos.every((p) => p.activo === true)).toBe(true);
      expect(mesas).toHaveLength(10);
      for (let numero = 1; numero <= 10; numero += 1) {
        expect(mesas[numero - 1]).toEqual({ id: numero, numero });
      }
      expect(pedidos).toHaveLength(0);
      expect(espiaDb).toHaveBeenCalled();
    },
    30_000
  );

  it('CA-1: ColaDeLaBarra es una unica consulta nombrada con seleccion minima y cumple limites AST (alias, profundidad y costo)', () => {
    const astCola = parse(QUERY_COLA_DE_LA_BARRA);
    expect(astCola.definitions).toHaveLength(1);
    const def = astCola.definitions[0];
    expect(def?.kind).toBe(Kind.OPERATION_DEFINITION);
    if (def?.kind === Kind.OPERATION_DEFINITION) {
      expect(def.operation).toBe('query');
      expect(def.name?.value).toBe('ColaDeLaBarra');
    }

    expect(QUERY_COLA_DE_LA_BARRA).toContain('pendientes: pedidos(estado: PENDIENTE)');
    expect(QUERY_COLA_DE_LA_BARRA).toContain('enPreparacion: pedidos(estado: EN_PREPARACION)');
    expect(QUERY_COLA_DE_LA_BARRA).not.toContain('gramosCafe');
    expect(QUERY_COLA_DE_LA_BARRA).not.toContain('variedad');
    expect(QUERY_COLA_DE_LA_BARRA).not.toContain('tamanio');
    expect(QUERY_COLA_DE_LA_BARRA).not.toContain('subtotal');
    expect(QUERY_COLA_DE_LA_BARRA).not.toContain('total');

    const erroresValidacion = validate(schema, astCola, [
      ...specifiedRules,
      limiteDeAlias(MAX_ALIAS_POR_OPERACION),
      limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA),
      limiteDeCosto(MAX_COSTO_CONSULTA),
    ]);
    expect(erroresValidacion).toHaveLength(0);

    const astMutacion = parse(MUTATION_CAMBIAR_ESTADO_PEDIDO);
    expect(astMutacion.definitions).toHaveLength(1);
    expect(MUTATION_CAMBIAR_ESTADO_PEDIDO).toContain('mutation CambiarEstadoPedido');
    expect(MUTATION_CAMBIAR_ESTADO_PEDIDO).toContain('$id: ID!');
    expect(MUTATION_CAMBIAR_ESTADO_PEDIDO).toContain('$estado: EstadoPedido!');
    expect(INTERVALO_REFRESCO_MS).toBe(10_000);
  });

  it('CA-1: formatearDestinoPedido muestra Mesa N o Barra cuando mesa es null y helpers de rol reflejan RBAC', () => {
    expect(formatearDestinoPedido({ numero: 4 })).toBe('Mesa 4');
    expect(formatearDestinoPedido(null)).toBe('Barra');
    expect(formatearDestinoPedido(undefined)).toBe('Barra');

    expect(obtenerSiguienteEstado('PENDIENTE')).toBe('EN_PREPARACION');
    expect(obtenerSiguienteEstado('EN_PREPARACION')).toBe('LISTO');
    expect(obtenerSiguienteEstado('LISTO')).toBeNull();
    expect(obtenerSiguienteEstado('ENTREGADO')).toBeNull();
    expect(obtenerSiguienteEstado('CANCELADO')).toBeNull();

    expect(puedeVerBarra('BARISTA')).toBe(true);
    expect(puedeVerBarra('MOZO')).toBe(true);
    expect(puedeVerBarra('ADMIN')).toBe(true);
    expect(puedeVerBarra('CLIENTE')).toBe(false);
    expect(puedeVerBarra(null)).toBe(false);

    expect(puedeOperarBarra('BARISTA')).toBe(true);
    expect(puedeOperarBarra('ADMIN')).toBe(true);
    expect(puedeOperarBarra('MOZO')).toBe(false);
    expect(puedeOperarBarra('CLIENTE')).toBe(false);
    expect(puedeOperarBarra(undefined)).toBe(false);
  });

  it('CA-4: graphql.js sigue siendo el unico modulo con fetch y barra.js/barra.html no usan innerHTML, outerHTML, document.write ni scripts inline', () => {
    const codigoGraphql = enmascararComentarios(fs.readFileSync(RUTA_GRAPHQL_JS, 'utf8'));
    const codigoBarra = enmascararComentarios(fs.readFileSync(RUTA_BARRA_JS, 'utf8'));
    const htmlBarra = fs.readFileSync(RUTA_BARRA_HTML, 'utf8');

    expect(codigoGraphql).toMatch(/\bfetch\s*\(/);
    expect(codigoBarra).not.toMatch(/\bfetch\s*\(/);
    expect(codigoBarra).not.toContain('/api/');
    expect(codigoBarra).not.toMatch(/\binnerHTML\b/);
    expect(codigoBarra).not.toMatch(/\bouterHTML\b/);
    expect(codigoBarra).not.toMatch(/\bdocument\.write\b/);

    expect(htmlBarra).toMatch(/<script\s+type="module"\s+src="\/js\/barra\.js"><\/script>/);
    expect(htmlBarra).not.toMatch(/\son(?:click|submit|change|input|load)=/i);
    expect(htmlBarra).not.toMatch(/<script(?![^>]*src="\/js\/barra\.js")/i);
    expect(htmlBarra).not.toMatch(/\sstyle=/i);
  });
});
