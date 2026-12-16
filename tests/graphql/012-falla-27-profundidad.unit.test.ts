import fs from 'fs';
import path from 'path';
import { buildSchema, parse, specifiedRules, validate } from 'graphql';
import { describe, expect, it } from 'vitest';

import {
  limiteDeProfundidad,
  MAX_PROFUNDIDAD_CONSULTA,
  MENSAJE_LIMITE_PROFUNDIDAD,
} from '../../src/graphql/seguridad';

const RUTA_SCHEMA = path.join(__dirname, '../../src/graphql/schema.graphql');
const schema = buildSchema(fs.readFileSync(RUTA_SCHEMA, 'utf8'));

function validarConLimiteProfundidad(
  documento: string,
  maxProfundidad = MAX_PROFUNDIDAD_CONSULTA
) {
  return validate(schema, parse(documento), [limiteDeProfundidad(maxProfundidad)]);
}

describe('012 — Nivel Unitario: Falla #27 (regla AST limiteDeProfundidad)', () => {
  it('CA-1: limiteDeProfundidad(6) acepta consultas de hasta 6 niveles de profundidad', () => {
    expect(MAX_PROFUNDIDAD_CONSULTA).toBe(6);

    const profundidadCinco = `
      query PedidoConVariedad($id: ID!) {
        pedido(id: $id) {
          items {
            producto {
              variedad {
                nombre
              }
            }
          }
        }
      }
    `;
    expect(validarConLimiteProfundidad(profundidadCinco)).toHaveLength(0);

    const profundidadSeis = `
      query ProfundidadExactaSeis($id: ID!) {
        pedido(id: $id) {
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
    expect(validarConLimiteProfundidad(profundidadSeis)).toHaveLength(0);
  });

  it('CA-2: limiteDeProfundidad(6) rechaza consulta ciclica de 7 niveles con BAD_USER_INPUT', () => {
    const ciclicaSiete = `
      query CiclicaSiete($id: ID!) {
        pedido(id: $id) {
          mesa {
            pedidos {
              mesa {
                pedidos {
                  mesa {
                    id
                  }
                }
              }
            }
          }
        }
      }
    `;

    const errores = validarConLimiteProfundidad(ciclicaSiete);
    expect(errores).toHaveLength(1);
    expect(errores[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(errores[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(errores[0]?.extensions?.codigoSeguridad).toBe('BAD_USER_INPUT');
  });

  it('CA-3: limiteDeProfundidad(6) expande fragmentos nombrados e inline y rechaza profundidad efectiva mayor a 6', () => {
    const fragmentoEnLimiteSeis = `
      fragment DetalleProducto on ItemPedido {
        producto {
          nombre
        }
      }
      query FragmentoPermitido($id: ID!) {
        pedido(id: $id) {
          ... on Pedido {
            mesa {
              pedidos {
                items {
                  ...DetalleProducto
                }
              }
            }
          }
        }
      }
    `;
    expect(validarConLimiteProfundidad(fragmentoEnLimiteSeis)).toHaveLength(0);

    const fragmentoNombradoSiete = `
      fragment CicloMesa on Mesa {
        pedidos {
          mesa {
            id
          }
        }
      }
      query ProfundaConFragmento($id: ID!) {
        pedido(id: $id) {
          mesa {
            pedidos {
              mesa {
                ...CicloMesa
              }
            }
          }
        }
      }
    `;
    const erroresNombrado = validarConLimiteProfundidad(fragmentoNombradoSiete);
    expect(erroresNombrado).toHaveLength(1);
    expect(erroresNombrado[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(erroresNombrado[0]?.extensions?.code).toBe('BAD_USER_INPUT');

    const fragmentoInlineSiete = `
      query ProfundaConInline($id: ID!) {
        pedido(id: $id) {
          ... on Pedido {
            mesa {
              ... on Mesa {
                pedidos {
                  mesa {
                    pedidos {
                      mesa {
                        id
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    `;
    const erroresInline = validarConLimiteProfundidad(fragmentoInlineSiete);
    expect(erroresInline).toHaveLength(1);
    expect(erroresInline[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(erroresInline[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });

  it('CA-4: limiteDeProfundidad(6) corta fragmentos ciclicos sin desbordamiento de pila', () => {
    const fragmentosCiclicos = `
      fragment CicloA on Pedido {
        mesa {
          ...CicloB
        }
      }
      fragment CicloB on Mesa {
        pedidos {
          ...CicloA
        }
      }
      query ConFragmentosCiclicos($id: ID!) {
        pedido(id: $id) {
          ...CicloA
        }
      }
    `;

    expect(() => validarConLimiteProfundidad(fragmentosCiclicos)).not.toThrow();

    const erroresCompletos = validate(schema, parse(fragmentosCiclicos), [
      ...specifiedRules,
      limiteDeProfundidad(MAX_PROFUNDIDAD_CONSULTA),
    ]);
    expect(erroresCompletos.length).toBeGreaterThan(0);
  });

  it('CA-5: limiteDeProfundidad(6) rechaza mutaciones profundas y documentos con varias operaciones si alguna supera 6 niveles', () => {
    const mutacionProfunda = `
      mutation CrearPedidoProfundo($input: NuevoPedidoInput!) {
        crearPedido(input: $input) {
          mesa {
            pedidos {
              mesa {
                pedidos {
                  mesa {
                    id
                  }
                }
              }
            }
          }
        }
      }
    `;
    const erroresMutacion = validarConLimiteProfundidad(mutacionProfunda);
    expect(erroresMutacion).toHaveLength(1);
    expect(erroresMutacion[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(erroresMutacion[0]?.extensions?.code).toBe('BAD_USER_INPUT');

    const multiplesOperaciones = `
      query Superficial {
        yo {
          id
        }
      }
      query Profunda($id: ID!) {
        pedido(id: $id) {
          mesa {
            pedidos {
              mesa {
                pedidos {
                  mesa {
                    id
                  }
                }
              }
            }
          }
        }
      }
    `;
    const erroresMultiples = validarConLimiteProfundidad(multiplesOperaciones);
    expect(erroresMultiples).toHaveLength(1);
    expect(erroresMultiples[0]?.message).toBe(MENSAJE_LIMITE_PROFUNDIDAD);
    expect(erroresMultiples[0]?.extensions?.code).toBe('BAD_USER_INPUT');
  });
});
