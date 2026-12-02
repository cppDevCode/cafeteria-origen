import { GraphQLError, type GraphQLFormattedError } from 'graphql';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  errorDemasiadasPeticiones,
  errorEntradaInvalida,
  errorNoAutenticado,
  errorNoEncontrado,
  errorProhibido,
  exigirAutenticacion,
  exigirRol,
  validarConZod,
} from '../../src/graphql/errores';
import { contieneMutacion, formatearErrorGraphQL } from '../../src/graphql/seguridad';

describe('001 — Nivel Unitario: Errores tipados, Zod, roles y formatError', () => {
  it('CA-4: validarConZod convierte fallos de esquema en BAD_USER_INPUT con mensaje en castellano', () => {
    const esquemaCantidad = z.object({
      cantidad: z
        .number({ invalid_type_error: 'La cantidad debe ser un número entero.' })
        .int('La cantidad debe ser un número entero.')
        .min(1, 'La cantidad debe estar entre 1 y 20.')
        .max(20, 'La cantidad debe estar entre 1 y 20.'),
    });

    expect(validarConZod(esquemaCantidad, { cantidad: 4 })).toEqual({ cantidad: 4 });

    let capturadoRango: unknown;
    try {
      validarConZod(esquemaCantidad, { cantidad: 0 });
    } catch (err) {
      capturadoRango = err;
    }

    expect(capturadoRango).toBeInstanceOf(GraphQLError);
    const errorRango = capturadoRango as GraphQLError;
    expect(errorRango.extensions.code).toBe('BAD_USER_INPUT');
    expect(errorRango.message).toBe('La cantidad debe estar entre 1 y 20.');

    const payloadXss = '<script>alert("xss")</script>';
    let capturadoTipo: unknown;
    try {
      validarConZod(esquemaCantidad, { cantidad: payloadXss });
    } catch (err) {
      capturadoTipo = err;
    }

    expect(capturadoTipo).toBeInstanceOf(GraphQLError);
    const errorTipo = capturadoTipo as GraphQLError;
    expect(errorTipo.extensions.code).toBe('BAD_USER_INPUT');
    expect(errorTipo.message).not.toContain('<script>');
  });

  it('CA-4: exigirRol lanza UNAUTHENTICATED sin sesion y FORBIDDEN cuando el rol no alcanza', () => {
    let errorAnonimo: unknown;
    try {
      exigirAutenticacion({ usuario: null });
    } catch (err) {
      errorAnonimo = err;
    }
    expect(errorAnonimo).toBeInstanceOf(GraphQLError);
    expect((errorAnonimo as GraphQLError).extensions.code).toBe('UNAUTHENTICATED');

    let errorSinSesionEnRol: unknown;
    try {
      exigirRol({ usuario: null }, ['admin']);
    } catch (err) {
      errorSinSesionEnRol = err;
    }
    expect(errorSinSesionEnRol).toBeInstanceOf(GraphQLError);
    expect((errorSinSesionEnRol as GraphQLError).extensions.code).toBe('UNAUTHENTICATED');

    let errorCliente: unknown;
    try {
      exigirRol(
        { usuario: { id: 7, username: 'cliente', rol: 'cliente', nombre: 'Cliente' } },
        ['admin', 'barista']
      );
    } catch (err) {
      errorCliente = err;
    }
    expect(errorCliente).toBeInstanceOf(GraphQLError);
    expect((errorCliente as GraphQLError).extensions.code).toBe('FORBIDDEN');

    const admin = exigirRol(
      { usuario: { id: 1, username: 'admin', rol: 'admin', nombre: 'Admin' } },
      ['admin']
    );
    expect(admin.rol).toBe('admin');

    expect(errorEntradaInvalida('Dato inválido.').extensions.code).toBe('BAD_USER_INPUT');
    expect(errorNoEncontrado().extensions.code).toBe('NOT_FOUND');
    expect(errorNoAutenticado().extensions.code).toBe('UNAUTHENTICATED');
    expect(errorProhibido().extensions.code).toBe('FORBIDDEN');
    expect(errorDemasiadasPeticiones().extensions.code).toBe('TOO_MANY_REQUESTS');
  });

  it('CA-5: formatearErrorGraphQL oculta stack trace y detalles SQL devolviendo INTERNAL_SERVER_ERROR', () => {
    const errorSqlCrudo = new Error(
      'error: relation "usuarios" does not exist at SELECT password FROM usuarios WHERE id = 1'
    );
    const formateadoInesperado: GraphQLFormattedError = {
      message: errorSqlCrudo.message,
      path: ['usuarios'],
      extensions: {
        code: 'INTERNAL_SERVER_ERROR',
        stacktrace: ['Error: relation "usuarios"', '    at Pool.query (/app/src/db.ts:30:12)'],
      },
    };

    const salidaInesperada = formatearErrorGraphQL(formateadoInesperado, errorSqlCrudo);
    expect(salidaInesperada.message).toBe('Ocurrió un error interno.');
    expect(salidaInesperada.extensions).toEqual({ code: 'INTERNAL_SERVER_ERROR' });
    expect(JSON.stringify(salidaInesperada)).not.toContain('SELECT password');
    expect(JSON.stringify(salidaInesperada)).not.toContain('stacktrace');

    const errorControlado = errorProhibido('No tenés permisos para realizar esta operación.');
    const formateadoControlado: GraphQLFormattedError = {
      message: errorControlado.message,
      path: ['cambiarRol'],
      extensions: {
        code: 'FORBIDDEN',
        stacktrace: ['GraphQLError: No tenés permisos...'],
      },
    };

    const salidaControlada = formatearErrorGraphQL(formateadoControlado, errorControlado);
    expect(salidaControlada.message).toBe('No tenés permisos para realizar esta operación.');
    expect(salidaControlada.extensions).toEqual({ code: 'FORBIDDEN' });
    expect(JSON.stringify(salidaControlada)).not.toContain('stacktrace');
  });

  it('CA-2: contieneMutacion detecta operaciones mutation en documentos GraphQL incluso con comentarios', () => {
    expect(contieneMutacion('mutation CerrarSesion { logout }')).toBe(true);
    expect(
      contieneMutacion('# intento por GET\n  mutation IntentarLogin { login(usuario: "a", contrasena: "b") { id } }')
    ).toBe(true);
    expect(contieneMutacion('query ConsultarYo { yo { id usuario } }')).toBe(false);
  });
});
