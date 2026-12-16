import fs from 'fs';
import path from 'path';
import { buildSchema, parse, specifiedRules, validate } from 'graphql';
import { describe, expect, it } from 'vitest';

import { validarConZod } from '../../src/graphql/errores';
import {
  esquemaLimiteListado,
  limiteDeCosto,
  LIMITE_LISTADO_DEFECTO,
  MAX_COSTO_CONSULTA,
  MAX_LIMITE_LISTADO,
  MENSAJE_LIMITE_COSTO,
  MENSAJE_LIMITE_LISTADO,
  MIN_LIMITE_LISTADO,
} from '../../src/graphql/seguridad';

const RUTA_SCHEMA = path.join(__dirname, '../../src/graphql/schema.graphql');
const schema = buildSchema(fs.readFileSync(RUTA_SCHEMA, 'utf8'));

interface ErrorRechazo {
  readonly mensaje: string;
  readonly codigo: unknown;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === 'object' && valor !== null;
}

function errorDeRechazo(accion: () => unknown): ErrorRechazo {
  try {
    accion();
  } catch (err: unknown) {
    const mensaje = err instanceof Error ? err.message : '';
    const codigo =
      esObjeto(err) && esObjeto(err.extensions) ? err.extensions.code : undefined;
    return { mensaje, codigo };
  }
  throw new Error('Se esperaba que la validacion rechazara la entrada.');
}

function validarConLimiteCosto(documento: string, maxCosto = MAX_COSTO_CONSULTA) {
  return validate(schema, parse(documento), [limiteDeCosto(maxCosto)]);
}

describe('013 — Nivel Unitario: Falla #28 (regla AST limiteDeCosto y esquemaLimiteListado)', () => {
  it('CA-1: limiteDeCosto(1000) rechaza consulta con listados anidados y multiples listados pesados con TOO_MANY_REQUESTS', () => {
    expect(MAX_COSTO_CONSULTA).toBe(1000);

    const listadosAnidados = `
      query ListadosAnidadosCostosos {
        pedidos {
          mesa {
            pedidos {
              items {
                producto {
                  nombre
                }
              }
            }
          }
        }
      }
    `;
    const erroresAnidados = validarConLimiteCosto(listadosAnidados);
    expect(erroresAnidados).toHaveLength(1);
    expect(erroresAnidados[0]?.message).toBe(MENSAJE_LIMITE_COSTO);
    expect(erroresAnidados[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
    expect(erroresAnidados[0]?.extensions?.codigoSeguridad).toBe('TOO_MANY_REQUESTS');

    const multiplesPesados = `
      query MultiplesListadosPesados {
        p1: pedidos {
          id estado total creadoEn
          mesa { id numero }
          items {
            cantidad subtotal
            producto { id nombre precio tipo variedad { nombre descripcion } }
          }
        }
        p2: pedidos {
          id estado total creadoEn
          mesa { id numero }
          items {
            cantidad subtotal
            producto { id nombre precio tipo variedad { nombre descripcion } }
          }
        }
        productos {
          id tipo nombre tamanio gramosCafe precio variedad { nombre descripcion }
        }
        resenas {
          id autor texto puntaje creadaEn
        }
      }
    `;
    const erroresMultiples = validarConLimiteCosto(multiplesPesados);
    expect(erroresMultiples).toHaveLength(1);
    expect(erroresMultiples[0]?.message).toBe(MENSAJE_LIMITE_COSTO);
    expect(erroresMultiples[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
  });

  it('CA-2: limiteDeCosto(1000) acepta consultas legitimas del dominio incluyendo ColaDeLaBarra', () => {
    const catalogoCompleto = `
      query CatalogoCompleto {
        productos {
          id tipo nombre tamanio gramosCafe precio
          variedad { nombre descripcion }
        }
      }
    `;
    expect(validarConLimiteCosto(catalogoCompleto)).toHaveLength(0);

    const pedidoCompleto = `
      query SeguirPedido($id: ID!) {
        pedido(id: $id) {
          id estado total creadoEn
          mesa { id numero }
          items {
            cantidad subtotal
            producto { id nombre precio variedad { nombre descripcion } }
          }
        }
      }
    `;
    expect(validarConLimiteCosto(pedidoCompleto)).toHaveLength(0);

    const colaDeLaBarra = `
      query ColaDeLaBarra {
        pendientes: pedidos(estado: PENDIENTE) {
          id estado total creadoEn
          mesa { numero }
          items {
            cantidad subtotal
            producto { nombre }
          }
        }
        enPreparacion: pedidos(estado: EN_PREPARACION) {
          id estado total creadoEn
          mesa { numero }
          items {
            cantidad subtotal
            producto { nombre }
          }
        }
      }
    `;
    expect(validarConLimiteCosto(colaDeLaBarra)).toHaveLength(0);
  });

  it('CA-3: limiteDeCosto(1000) contabiliza fragmentos nombrados repetidos e inline y corta fragmentos ciclicos sin desbordamiento', () => {
    const fragmentosRepetidos = `
      fragment PedidoCompleto on Pedido {
        id estado total creadoEn
        mesa { id numero }
        items {
          cantidad subtotal
          producto {
            id nombre precio tipo
            variedad { nombre descripcion }
          }
        }
      }
      query CostoEnFragmentosRepetidos {
        a1: pedidos { ...PedidoCompleto }
        a2: pedidos { ...PedidoCompleto }
      }
    `;
    const erroresRepetidos = validarConLimiteCosto(fragmentosRepetidos);
    expect(erroresRepetidos).toHaveLength(1);
    expect(erroresRepetidos[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');
    expect(erroresRepetidos[0]?.message).toBe(MENSAJE_LIMITE_COSTO);

    const fragmentoInline = `
      query CostoEnInline {
        pedidos {
          ... on Pedido {
            mesa {
              ... on Mesa {
                pedidos {
                  items {
                    producto {
                      nombre
                    }
                  }
                }
              }
            }
          }
        }
      }
    `;
    const erroresInline = validarConLimiteCosto(fragmentoInline);
    expect(erroresInline).toHaveLength(1);
    expect(erroresInline[0]?.extensions?.code).toBe('TOO_MANY_REQUESTS');

    const fragmentosCiclicos = `
      fragment CicloA on Pedido {
        mesa { ...CicloB }
      }
      fragment CicloB on Mesa {
        pedidos { ...CicloA }
      }
      query ConCiclo($id: ID!) {
        pedido(id: $id) { ...CicloA }
      }
    `;
    expect(() => validarConLimiteCosto(fragmentosCiclicos)).not.toThrow();
    const erroresCiclo = validate(schema, parse(fragmentosCiclicos), [
      ...specifiedRules,
      limiteDeCosto(MAX_COSTO_CONSULTA),
    ]);
    expect(erroresCiclo.length).toBeGreaterThan(0);
  });

  it('CA-4: esquemaLimiteListado rechaza valores fuera de 1..100 y decimales sin reflejar la entrada', () => {
    expect(MIN_LIMITE_LISTADO).toBe(1);
    expect(MAX_LIMITE_LISTADO).toBe(100);
    expect(LIMITE_LISTADO_DEFECTO).toBe(50);

    for (const invalido of [0, -5, 101, 500, 1.5, 2147483648]) {
      const error = errorDeRechazo(() => validarConZod(esquemaLimiteListado, invalido));
      expect(error.codigo).toBe('BAD_USER_INPUT');
      expect(error.mensaje).toBe(MENSAJE_LIMITE_LISTADO);
      if (invalido !== 0 && invalido !== 1) {
        expect(error.mensaje).not.toContain(String(invalido));
      }
    }

    expect(validarConZod(esquemaLimiteListado, 1)).toBe(1);
    expect(validarConZod(esquemaLimiteListado, 50)).toBe(50);
    expect(validarConZod(esquemaLimiteListado, 100)).toBe(100);
    expect(validarConZod(esquemaLimiteListado, null)).toBeNull();
    expect(validarConZod(esquemaLimiteListado, undefined)).toBeUndefined();
  });
});
