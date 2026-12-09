import { describe, expect, it } from 'vitest';

import {
  aUsuarioGraphQL,
  esquemaLogin,
  LONGITUD_MAX_CONTRASENA_LOGIN,
  LONGITUD_MAX_USUARIO_LOGIN,
  mapearRolAGraphQL,
  MENSAJE_CAMPOS_REQUERIDOS_LOGIN,
  MENSAJE_CONTRASENA_LARGA_LOGIN,
  MENSAJE_USUARIO_LARGO_LOGIN,
} from '../../src/graphql/resolvers/usuario.resolvers';
import type { Usuario } from '../../src/tipos';

describe('002 — Nivel Unitario: esquemaLogin y transformadores de Usuario', () => {
  it('CA-3: esquemaLogin recorta espacios en usuario, rechaza vacios y preserva espacios en contrasena', () => {
    const validoConEspacios = esquemaLogin.safeParse({
      usuario: '  valentina  ',
      contrasena: '  Clave Con Espacios 2026!  ',
    });

    expect(validoConEspacios.success).toBe(true);
    if (validoConEspacios.success) {
      expect(validoConEspacios.data.usuario).toBe('valentina');
      expect(validoConEspacios.data.contrasena).toBe('  Clave Con Espacios 2026!  ');
    }

    const usuarioVacio = esquemaLogin.safeParse({ usuario: '', contrasena: 'abc' });
    expect(usuarioVacio.success).toBe(false);
    if (!usuarioVacio.success) {
      expect(usuarioVacio.error.issues[0]?.message).toBe(MENSAJE_CAMPOS_REQUERIDOS_LOGIN);
    }

    const usuarioSoloEspacios = esquemaLogin.safeParse({
      usuario: '   \t\n  ',
      contrasena: 'abc',
    });
    expect(usuarioSoloEspacios.success).toBe(false);
    if (!usuarioSoloEspacios.success) {
      expect(usuarioSoloEspacios.error.issues[0]?.message).toBe(MENSAJE_CAMPOS_REQUERIDOS_LOGIN);
    }

    const contrasenaVacia = esquemaLogin.safeParse({ usuario: 'valentina', contrasena: '' });
    expect(contrasenaVacia.success).toBe(false);
    if (!contrasenaVacia.success) {
      expect(contrasenaVacia.error.issues[0]?.message).toBe(MENSAJE_CAMPOS_REQUERIDOS_LOGIN);
    }
  });

  it('CA-4: esquemaLogin rechaza usuario mayor a 100 caracteres y contrasena mayor a 200 caracteres', () => {
    const enElBorde = esquemaLogin.safeParse({
      usuario: 'u'.repeat(LONGITUD_MAX_USUARIO_LOGIN),
      contrasena: 'c'.repeat(LONGITUD_MAX_CONTRASENA_LOGIN),
    });
    expect(enElBorde.success).toBe(true);

    const usuarioExcedido = esquemaLogin.safeParse({
      usuario: 'u'.repeat(LONGITUD_MAX_USUARIO_LOGIN + 1),
      contrasena: 'clave',
    });
    expect(usuarioExcedido.success).toBe(false);
    if (!usuarioExcedido.success) {
      expect(usuarioExcedido.error.issues[0]?.message).toBe(MENSAJE_USUARIO_LARGO_LOGIN);
    }

    const contrasenaExcedida = esquemaLogin.safeParse({
      usuario: 'valentina',
      contrasena: 'c'.repeat(LONGITUD_MAX_CONTRASENA_LOGIN + 1),
    });
    expect(contrasenaExcedida.success).toBe(false);
    if (!contrasenaExcedida.success) {
      expect(contrasenaExcedida.error.issues[0]?.message).toBe(MENSAJE_CONTRASENA_LARGA_LOGIN);
    }
  });

  it('CA-11: esquemaLogin no refleja payloads HTML ni scripts en mensajes de error', () => {
    const payloadXss = '<script>alert("xss")</script>';
    const fallo = esquemaLogin.safeParse({
      usuario: payloadXss.repeat(10),
      contrasena: '',
    });

    expect(fallo.success).toBe(false);
    if (!fallo.success) {
      for (const issue of fallo.error.issues) {
        expect(issue.message).not.toContain('<script>');
        expect(issue.message).not.toContain('alert(');
      }
    }
  });

  it('CA-1: aUsuarioGraphQL transforma id numerico a string, mapea los cuatro roles y omite datos sensibles', () => {
    expect(mapearRolAGraphQL('admin')).toBe('ADMIN');
    expect(mapearRolAGraphQL('barista')).toBe('BARISTA');
    expect(mapearRolAGraphQL('mozo')).toBe('MOZO');
    expect(mapearRolAGraphQL('cliente')).toBe('CLIENTE');

    const filaCompleta: Usuario = {
      id: 42,
      username: 'valentina',
      password: '$2a$12$hashSecretoQueJamasDebeSalirAlCliente',
      rol: 'admin',
      nombre: 'Valentina',
      creado_en: new Date('2026-12-01T10:00:00.000Z'),
    };

    const proyectado = aUsuarioGraphQL(filaCompleta);
    expect(proyectado).toEqual({
      id: '42',
      usuario: 'valentina',
      rol: 'ADMIN',
    });
    expect(Object.keys(proyectado).sort()).toEqual(['id', 'rol', 'usuario']);
    expect(JSON.stringify(proyectado)).not.toContain('$2a$12$');
  });
});
