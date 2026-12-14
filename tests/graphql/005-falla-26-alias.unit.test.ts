import fs from 'fs';
import path from 'path';
import {
  buildSchema,
  GraphQLError,
  parse,
  validate,
  type GraphQLFormattedError,
} from 'graphql';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  limpiarFallosCuentaLogin,
  MAX_INTENTOS_LOGIN_CUENTA,
  MAX_INTENTOS_LOGIN_IP,
  MENSAJE_DEMASIADOS_INTENTOS_LOGIN,
  obtenerIpCliente,
  registrarFalloRateLimitLogin,
  reiniciarRateLimitLogin,
  VENTANA_LOGIN_MS,
  verificarRateLimitLogin,
} from '../../src/graphql/rate-limit';
import {
  formatearErrorGraphQL,
  limiteDeAlias,
  MAX_ALIAS_POR_OPERACION,
  MENSAJE_LIMITE_ALIAS,
} from '../../src/graphql/seguridad';

const RUTA_SCHEMA = path.join(__dirname, '../../src/graphql/schema.graphql');
const schema = buildSchema(fs.readFileSync(RUTA_SCHEMA, 'utf8'));

function validarConLimiteAlias(documento: string, maxAlias = MAX_ALIAS_POR_OPERACION) {
  return validate(schema, parse(documento), [limiteDeAlias(maxAlias)]);
}

describe('005 — Nivel Unitario: Falla #26 (limiteDeAlias AST y rate-limit de login)', () => {
  beforeEach(() => {
    reiniciarRateLimitLogin();
  });

  afterEach(() => {
    reiniciarRateLimitLogin();
  });

  it('CA-1: limiteDeAlias rechaza documentos con mas de 5 alias directos y CA-3 acepta hasta 5 alias', () => {
    expect(MAX_ALIAS_POR_OPERACION).toBe(5);

    const sinAlias = `
      query SinAlias {
        yo {
          id
          usuario
          rol
        }
      }
    `;
    expect(validarConLimiteAlias(sinAlias)).toHaveLength(0);

    const cincoAlias = `
      query CincoAlias {
        a1: yo { id }
        a2: yo { id }
        a3: yo { id }
        a4: yo { id }
        a5: yo { id }
      }
    `;
    expect(validarConLimiteAlias(cincoAlias)).toHaveLength(0);

    const seisAlias = `
      mutation SeisAliasLogin {
        a1: login(usuario: "u1", contrasena: "c1") { id }
        a2: login(usuario: "u2", contrasena: "c2") { id }
        a3: login(usuario: "u3", contrasena: "c3") { id }
        a4: login(usuario: "u4", contrasena: "c4") { id }
        a5: login(usuario: "u5", contrasena: "c5") { id }
        a6: login(usuario: "u6", contrasena: "c6") { id }
      }
    `;
    const errores = validarConLimiteAlias(seisAlias);
    expect(errores).toHaveLength(1);
    expect(errores[0]?.message).toBe(MENSAJE_LIMITE_ALIAS);
    expect(errores[0]?.extensions?.code).toBe('BAD_USER_INPUT');
    expect(errores[0]?.extensions?.codigoSeguridad).toBe('BAD_USER_INPUT');

    const errorApolloValidacion: GraphQLFormattedError = {
      message: MENSAJE_LIMITE_ALIAS,
      locations: [{ line: 2, column: 7 }],
      extensions: {
        code: 'GRAPHQL_VALIDATION_FAILED',
        codigoSeguridad: 'BAD_USER_INPUT',
        stacktrace: ['GraphQLError: ...'],
      },
    };
    const formateado = formatearErrorGraphQL(
      errorApolloValidacion,
      new Error(MENSAJE_LIMITE_ALIAS)
    );
    expect(formateado.message).toBe(MENSAJE_LIMITE_ALIAS);
    expect(formateado.extensions).toEqual({ code: 'BAD_USER_INPUT' });
    expect(JSON.stringify(formateado)).not.toContain('codigoSeguridad');
    expect(JSON.stringify(formateado)).not.toContain('stacktrace');
  });

  it('CA-2: limiteDeAlias contabiliza alias dentro de fragmentos nombrados e inline evitando evasion', () => {
    const fragmentosNombrados = `
      fragment BloqueA on Query {
        a1: yo { id }
        a2: yo { id }
        a3: yo { id }
      }
      fragment BloqueB on Query {
        a4: yo { id }
        a5: yo { id }
        a6: yo { id }
      }
      query FragmentosNombrados {
        ...BloqueA
        ...BloqueB
      }
    `;
    const erroresNombrados = validarConLimiteAlias(fragmentosNombrados);
    expect(erroresNombrados).toHaveLength(1);
    expect(erroresNombrados[0]?.message).toBe(MENSAJE_LIMITE_ALIAS);
    expect(erroresNombrados[0]?.extensions?.codigoSeguridad).toBe('BAD_USER_INPUT');

    const fragmentoRepetido = `
      fragment BloqueTres on Query {
        a1: yo { id }
        a2: yo { id }
        a3: yo { id }
      }
      query FragmentoRepetido {
        ...BloqueTres
        ...BloqueTres
      }
    `;
    expect(validarConLimiteAlias(fragmentoRepetido)).toHaveLength(1);

    const fragmentosInline = `
      query FragmentosInline {
        ... on Query {
          a1: yo { id }
          a2: yo { id }
          a3: yo { id }
        }
        ... on Query {
          a4: yo { id }
          a5: yo { id }
          a6: yo { id }
        }
      }
    `;
    expect(validarConLimiteAlias(fragmentosInline)).toHaveLength(1);

    const aliasAnidados = `
      query AliasAnidados {
        a1: yo {
          x1: id
          x2: usuario
          x3: rol
        }
        a2: yo {
          x4: id
          x5: usuario
        }
      }
    `;
    expect(validarConLimiteAlias(aliasAnidados)).toHaveLength(1);

    const fragmentosPermitidos = `
      fragment BloqueDos on Query {
        a1: yo { id }
        a2: yo { id }
      }
      query CincoTotales {
        ...BloqueDos
        ... on Query {
          a3: yo { id }
          a4: yo { id }
          a5: yo { id }
        }
      }
    `;
    expect(validarConLimiteAlias(fragmentosPermitidos)).toHaveLength(0);

    const fragmentosCiclicos = `
      fragment FragA on Query {
        a1: yo { id }
        ...FragB
      }
      fragment FragB on Query {
        a2: yo { id }
        ...FragA
      }
      query Ciclo {
        ...FragA
      }
    `;
    expect(() => validarConLimiteAlias(fragmentosCiclicos)).not.toThrow();
  });

  it('CA-4: rateLimit bloquea la cuenta al sexto intento fallido con TOO_MANY_REQUESTS sin afectar otras cuentas', () => {
    expect(MAX_INTENTOS_LOGIN_CUENTA).toBe(5);
    expect(MAX_INTENTOS_LOGIN_IP).toBe(10);
    expect(VENTANA_LOGIN_MS).toBe(15 * 60 * 1000);

    const t0 = 1_700_000_000_000;

    for (let i = 0; i < 4; i++) {
      registrarFalloRateLimitLogin(i % 2 === 0 ? 'Admin' : ' admin ', '10.0.0.1', t0 + i * 1000);
      expect(() => verificarRateLimitLogin('admin', '10.0.0.1', t0 + i * 1000)).not.toThrow();
    }

    registrarFalloRateLimitLogin('ADMIN', '10.0.0.1', t0 + 5000);

    let errorCapturado: unknown;
    try {
      verificarRateLimitLogin('admin', '10.0.0.99', t0 + 6000);
    } catch (error) {
      errorCapturado = error;
    }

    expect(errorCapturado).toBeInstanceOf(GraphQLError);
    if (errorCapturado instanceof GraphQLError) {
      expect(errorCapturado.extensions.code).toBe('TOO_MANY_REQUESTS');
      expect(errorCapturado.message).toBe(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    }

    expect(() => verificarRateLimitLogin('barista', '10.0.0.1', t0 + 6000)).not.toThrow();
    expect(() => verificarRateLimitLogin('barista', '10.0.0.2', t0 + 6000)).not.toThrow();
  });

  it('CA-6: rateLimit bloquea la IP tras 10 intentos fallidos rotando cuentas distintas', () => {
    const t0 = 1_700_000_100_000;
    const ipAtacante = '192.168.1.50';

    for (let i = 1; i <= 10; i++) {
      registrarFalloRateLimitLogin(`usuario_spray_${i}`, ipAtacante, t0 + i * 500);
    }

    let errorIp: unknown;
    try {
      verificarRateLimitLogin('usuario_spray_11', ipAtacante, t0 + 6000);
    } catch (error) {
      errorIp = error;
    }

    expect(errorIp).toBeInstanceOf(GraphQLError);
    if (errorIp instanceof GraphQLError) {
      expect(errorIp.extensions.code).toBe('TOO_MANY_REQUESTS');
      expect(errorIp.message).toBe(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    }

    expect(() => verificarRateLimitLogin('usuario_spray_11', '192.168.1.99', t0 + 6000)).not.toThrow();

    const reqConIpYProxyFalso = {
      ip: '10.20.30.40',
      headers: { 'x-forwarded-for': '8.8.8.8' },
      socket: { remoteAddress: '127.0.0.1' },
    };
    expect(obtenerIpCliente(reqConIpYProxyFalso)).toBe('10.20.30.40');

    const reqSoloSocket = {
      headers: { 'x-forwarded-for': '8.8.8.8' },
      socket: { remoteAddress: '10.20.30.41' },
    };
    expect(obtenerIpCliente(reqSoloSocket)).toBe('10.20.30.41');
    expect(obtenerIpCliente(undefined)).toBeNull();
  });

  it('CA-7: rateLimit reinicia fallos tras login exitoso previo al bloqueo y libera al vencer la ventana de 15 minutos', () => {
    const t0 = 1_700_000_200_000;

    for (let i = 0; i < 3; i++) {
      registrarFalloRateLimitLogin('valentina', '10.0.0.10', t0 + i * 100);
    }
    limpiarFallosCuentaLogin('  VALENTINA  ');

    for (let i = 0; i < 4; i++) {
      registrarFalloRateLimitLogin('valentina', '10.0.0.11', t0 + 1000 + i * 100);
      expect(() => verificarRateLimitLogin('valentina', '10.0.0.11', t0 + 2000)).not.toThrow();
    }

    registrarFalloRateLimitLogin('valentina', '10.0.0.11', t0 + 3000);
    expect(() => verificarRateLimitLogin('valentina', '10.0.0.11', t0 + 3000)).toThrow(
      MENSAJE_DEMASIADOS_INTENTOS_LOGIN
    );

    expect(() =>
      verificarRateLimitLogin('valentina', '10.0.0.11', t0 + 1000 + VENTANA_LOGIN_MS - 1)
    ).toThrow(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    expect(() =>
      verificarRateLimitLogin('valentina', '10.0.0.11', t0 + 3000 + VENTANA_LOGIN_MS)
    ).not.toThrow();

    const tIp = 1_700_001_000_000;
    for (let i = 0; i < 10; i++) {
      registrarFalloRateLimitLogin(`rotada_${i}`, '172.16.0.8', tIp);
    }
    expect(() =>
      verificarRateLimitLogin('rotada_nueva', '172.16.0.8', tIp + VENTANA_LOGIN_MS - 1)
    ).toThrow(MENSAJE_DEMASIADOS_INTENTOS_LOGIN);
    expect(() =>
      verificarRateLimitLogin('rotada_nueva', '172.16.0.8', tIp + VENTANA_LOGIN_MS)
    ).not.toThrow();
  });
});
