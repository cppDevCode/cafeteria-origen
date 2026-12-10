import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { GraphQLError } from 'graphql';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as db from '../../src/db';
import { validarConZod } from '../../src/graphql/errores';
import {
  MAX_ID_POSTGRES,
  MENSAJE_AUTOCAMBIO_ROL,
  MENSAJE_ROL_INVALIDO,
  MENSAJE_USUARIO_ID_INVALIDO,
  MENSAJE_USUARIO_NO_ENCONTRADO,
  adminResolvers,
  esquemaCambiarRol,
  esquemaProbarConexion,
  esquemaReportePorOrigen,
} from '../../src/graphql/resolvers/admin.resolvers';
import { tieneFirmaBinariaValida } from '../../src/routes/admin.routes';
import {
  HOSTS_PERMITIDOS,
  MENSAJE_HOST_NO_PERMITIDO,
  TIMEOUT_PING_MS,
  probarConexion,
  type EjecutorSpawn,
} from '../../src/services/conexion.service';
import {
  MENSAJE_FECHA_FORMATO,
  MENSAJE_FECHA_INEXISTENTE,
  MENSAJE_RANGO_FECHAS,
  OFFSET_ARGENTINA,
  REGEX_FECHA_YYYY_MM_DD,
  esFechaCalendarioValida,
  finExclusivoDiaArgentina,
  inicioDiaArgentina,
  reportePorOrigen,
} from '../../src/services/reportes.service';
import type { TipoProducto, Variedad } from '../../src/tipos';
import { ErrorValidacion } from '../../src/validacion';

interface ProcesoSimulado extends EventEmitter {
  kill: ReturnType<typeof vi.fn>;
}

function crearProcesoSimulado(): ProcesoSimulado {
  const emisor = new EventEmitter();
  const kill = vi.fn(() => true);
  return Object.assign(emisor, { kill });
}

function capturarErrorGraphQL(accion: () => unknown): GraphQLError {
  let capturado: unknown;
  try {
    accion();
  } catch (err) {
    capturado = err;
  }
  expect(capturado).toBeInstanceOf(GraphQLError);
  if (!(capturado instanceof GraphQLError)) {
    throw new Error('Se esperaba un GraphQLError.');
  }
  return capturado;
}

interface FilaReporteOrigen {
  origen: string;
  unidades: number;
  facturado: number;
}

interface RegistroLimpiezaDb {
  productoIds: number[];
  pedidoIds: number[];
}

async function insertarProductoPrueba(
  registro: RegistroLimpiezaDb,
  datos: {
    tipo: TipoProducto;
    variedad: Variedad | string | null;
    precioBase: number;
  }
): Promise<number> {
  const nombre = `test_017_unit_${crypto.randomUUID()}`;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO productos
       (nombre, tipo, variedad, tamano, gramos, precio_base, precio_por_gramo, descripcion)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [nombre, datos.tipo, datos.variedad, 'Mediano', 18, datos.precioBase, 0, 'Producto prueba 017']
  );
  const id = rows[0].id;
  registro.productoIds.push(id);
  return id;
}

async function insertarPedidoConItem(
  registro: RegistroLimpiezaDb,
  datos: {
    productoId: number;
    cantidad: number;
    precioUnitario: number;
    estado: string;
    creadoEnIso: string;
  }
): Promise<number> {
  const total = datos.cantidad * datos.precioUnitario;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO pedidos (mesa, cliente, estado, total, creado_en)
     VALUES ($1, $2, $3, $4, $5::timestamptz)
     RETURNING id`,
    ['99', '__test_017_unit__', datos.estado, total, datos.creadoEnIso]
  );
  const pedidoId = rows[0].id;
  registro.pedidoIds.push(pedidoId);

  await db.query(
    `INSERT INTO pedido_items (pedido_id, producto_id, cantidad, precio_unitario)
     VALUES ($1, $2, $3, $4)`,
    [pedidoId, datos.productoId, datos.cantidad, datos.precioUnitario]
  );

  return pedidoId;
}

async function limpiarRegistrosDb(registro: RegistroLimpiezaDb): Promise<void> {
  if (registro.pedidoIds.length > 0) {
    await db.query('DELETE FROM pedido_items WHERE pedido_id = ANY($1::int[])', [
      registro.pedidoIds,
    ]);
    await db.query('DELETE FROM pedidos WHERE id = ANY($1::int[])', [registro.pedidoIds]);
    registro.pedidoIds.length = 0;
  }
  if (registro.productoIds.length > 0) {
    await db.query('DELETE FROM productos WHERE id = ANY($1::int[])', [registro.productoIds]);
    registro.productoIds.length = 0;
  }
}

describe('017 — Nivel Unitario: conexion, reportes, firma binaria y esquemas Zod de administracion', () => {
  const limpieza: RegistroLimpiezaDb = {
    productoIds: [],
    pedidoIds: [],
  };

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await limpiarRegistrosDb(limpieza);
  });

  it('CA-3: probarConexion en servicio rechaza host fuera de lista blanca o con metacaracteres sin invocar spawn', async () => {
    expect(HOSTS_PERMITIDOS).toEqual(['127.0.0.1', 'localhost', 'google.com', '8.8.8.8']);
    expect(MENSAJE_HOST_NO_PERMITIDO).toBe('El host indicado no está permitido.');

    const ejecutor = vi.fn(() => crearProcesoSimulado() as unknown as ChildProcess);
    const hostsInvalidos = [
      '127.0.0.1; whoami',
      '127.0.0.1 && id',
      'evil.com',
      ' 127.0.0.1',
      '127.0.0.1 ',
      'LOCALHOST',
      '',
    ];

    for (const host of hostsInvalidos) {
      let capturado: unknown;
      try {
        await probarConexion(host, ejecutor as unknown as EjecutorSpawn);
      } catch (err) {
        capturado = err;
      }

      expect(capturado).toBeInstanceOf(ErrorValidacion);
      if (capturado instanceof ErrorValidacion) {
        expect(capturado.message).toBe(MENSAJE_HOST_NO_PERMITIDO);
        if (host.trim().length > 0) {
          expect(capturado.message).not.toContain(host);
        }
      }
    }

    expect(ejecutor).not.toHaveBeenCalled();
  });

  it('CA-9: probarConexion en servicio ejecuta ping con shell false y devuelve true ante codigo 0', async () => {
    for (const host of HOSTS_PERMITIDOS) {
      const proceso = crearProcesoSimulado();
      const ejecutor = vi.fn(() => proceso as unknown as ChildProcess);

      const promesa = probarConexion(host, ejecutor as unknown as EjecutorSpawn);

      expect(ejecutor).toHaveBeenCalledTimes(1);
      expect(ejecutor).toHaveBeenCalledWith('ping', ['-c', '3', host], { shell: false });

      proceso.emit('close', 0);
      await expect(promesa).resolves.toBe(true);
      expect(proceso.kill).not.toHaveBeenCalled();
    }
  });

  it('CA-9: probarConexion en servicio devuelve false ante codigo distinto de 0 o evento error', async () => {
    const procesoCodigoFallido = crearProcesoSimulado();
    const ejecutorCodigoFallido = vi.fn(() => procesoCodigoFallido as unknown as ChildProcess);

    const promesaCodigoFallido = probarConexion(
      '127.0.0.1',
      ejecutorCodigoFallido as unknown as EjecutorSpawn
    );
    procesoCodigoFallido.emit('close', 1);
    await expect(promesaCodigoFallido).resolves.toBe(false);

    const procesoConError = crearProcesoSimulado();
    const ejecutorConError = vi.fn(() => procesoConError as unknown as ChildProcess);

    const promesaConError = probarConexion(
      'localhost',
      ejecutorConError as unknown as EjecutorSpawn
    );
    procesoConError.emit('error', new Error('ENOENT'));
    await expect(promesaConError).resolves.toBe(false);
  });

  it('CA-9: probarConexion en servicio mata el proceso y devuelve false al vencer el timeout de 5000 ms', async () => {
    expect(TIMEOUT_PING_MS).toBe(5000);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const proceso = crearProcesoSimulado();
      const ejecutor = vi.fn(() => proceso as unknown as ChildProcess);

      const promesa = probarConexion('8.8.8.8', ejecutor as unknown as EjecutorSpawn);

      expect(ejecutor).toHaveBeenCalledWith('ping', ['-c', '3', '8.8.8.8'], { shell: false });
      expect(proceso.kill).not.toHaveBeenCalled();

      vi.advanceTimersByTime(TIMEOUT_PING_MS - 1);
      expect(proceso.kill).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(proceso.kill).toHaveBeenCalledTimes(1);

      // Emitir close tardío después del timeout no debe alterar la resolución única
      proceso.emit('close', 0);

      await expect(promesa).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('CA-8: esFechaCalendarioValida rechaza fechas inexistentes, vacias o con espacios y acepta YYYY-MM-DD validas', () => {
    expect(REGEX_FECHA_YYYY_MM_DD.test('2031-06-15')).toBe(true);
    expect(OFFSET_ARGENTINA).toBe('-03:00');
    expect(MENSAJE_FECHA_FORMATO).toBe('La fecha debe tener formato YYYY-MM-DD.');
    expect(MENSAJE_FECHA_INEXISTENTE).toBe('La fecha indicada no existe en el calendario.');
    expect(MENSAJE_RANGO_FECHAS).toBe(
      "La fecha 'desde' no puede ser posterior a la fecha 'hasta'."
    );

    expect(esFechaCalendarioValida('2026-06-15')).toBe(true);
    expect(esFechaCalendarioValida('2024-02-29')).toBe(true);
    expect(esFechaCalendarioValida('2031-01-01')).toBe(true);
    expect(esFechaCalendarioValida('2031-12-31')).toBe(true);

    expect(esFechaCalendarioValida('2026-02-30')).toBe(false);
    expect(esFechaCalendarioValida('2026-02-29')).toBe(false);
    expect(esFechaCalendarioValida('2026-04-31')).toBe(false);
    expect(esFechaCalendarioValida('2026-13-01')).toBe(false);
    expect(esFechaCalendarioValida('2026-00-10')).toBe(false);
    expect(esFechaCalendarioValida('2026-06-00')).toBe(false);

    expect(esFechaCalendarioValida('')).toBe(false);
    expect(esFechaCalendarioValida('   ')).toBe(false);
    expect(esFechaCalendarioValida(' 2026-06-15')).toBe(false);
    expect(esFechaCalendarioValida('2026-06-15 ')).toBe(false);
    expect(esFechaCalendarioValida('15/06/2026')).toBe(false);
    expect(esFechaCalendarioValida('2026-6-5')).toBe(false);

    expect(inicioDiaArgentina('2031-06-15').toISOString()).toBe('2031-06-15T03:00:00.000Z');
    expect(finExclusivoDiaArgentina('2031-06-15').toISOString()).toBe('2031-06-16T03:00:00.000Z');
    expect(finExclusivoDiaArgentina('2031-12-31').toISOString()).toBe('2032-01-01T03:00:00.000Z');
  });

  it('CA-8: reportePorOrigen en servicio delimita el rango en zona -03:00 e incluye pedido de las 23:30 Argentina en el mismo dia', async () => {
    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1200,
    });
    const prodColombia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Colombia',
      precioBase: 1500,
    });

    // Día anterior a las 23:59:59 Argentina (2031-06-15T02:59:59Z) -> fuera de 2031-06-15
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 5,
      precioUnitario: 1200,
      estado: 'entregado',
      creadoEnIso: '2031-06-14T23:59:59-03:00',
    });

    // 23:30 hora Argentina del 2031-06-15 (= 2031-06-16T02:30:00.000Z en UTC) -> pertenece a 2031-06-15
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 2,
      precioUnitario: 1200,
      estado: 'entregado',
      creadoEnIso: '2031-06-15T23:30:00-03:00',
    });

    // 00:00:00 hora Argentina del 2031-06-16 (= 2031-06-16T03:00:00.000Z en UTC) -> pertenece a 2031-06-16
    await insertarPedidoConItem(limpieza, {
      productoId: prodColombia,
      cantidad: 3,
      precioUnitario: 1500,
      estado: 'entregado',
      creadoEnIso: '2031-06-16T00:00:00-03:00',
    });

    const soloDia15 = await reportePorOrigen('2031-06-15', '2031-06-15');
    expect(soloDia15).toEqual([{ origen: 'Brasil', unidades: 2, facturado: 2400 }]);

    const soloDia16 = await reportePorOrigen('2031-06-16', '2031-06-16');
    expect(soloDia16).toEqual([{ origen: 'Colombia', unidades: 3, facturado: 4500 }]);

    const desdeDia16 = await reportePorOrigen('2031-06-16', null);
    expect(desdeDia16).toEqual([{ origen: 'Colombia', unidades: 3, facturado: 4500 }]);

    const rangoCompleto = await reportePorOrigen('2031-06-14', '2031-06-16');
    expect(rangoCompleto).toEqual([
      { origen: 'Brasil', unidades: 7, facturado: 8400 },
      { origen: 'Colombia', unidades: 3, facturado: 4500 },
    ]);
  });

  it('CA-7: reportePorOrigen en servicio excluye pasteleria, pedidos cancelados y ordena origenes alfabeticamente', async () => {
    const antes: readonly FilaReporteOrigen[] = await reportePorOrigen();
    const mapaAntes = new Map<string, FilaReporteOrigen>(
      antes.map((fila: FilaReporteOrigen) => [fila.origen, fila])
    );

    const prodEtiopia = await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Etiopía',
      precioBase: 1800,
    });
    const prodBrasil = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Brasil',
      precioBase: 1000,
    });
    const prodColombia = await insertarProductoPrueba(limpieza, {
      tipo: 'espresso',
      variedad: 'Colombia',
      precioBase: 1400,
    });
    const prodPasteleria = await insertarProductoPrueba(limpieza, {
      tipo: 'pasteleria',
      variedad: null,
      precioBase: 900,
    });
    await insertarProductoPrueba(limpieza, {
      tipo: 'filtrado',
      variedad: 'Kenia_Sin_Ventas_017',
      precioBase: 2000,
    });

    // Ventas válidas en orden no alfabético (Etiopía, Brasil, Colombia)
    await insertarPedidoConItem(limpieza, {
      productoId: prodEtiopia,
      cantidad: 2,
      precioUnitario: 1800,
      estado: 'entregado',
      creadoEnIso: '2031-07-10T10:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 4,
      precioUnitario: 1000,
      estado: 'pendiente',
      creadoEnIso: '2031-07-10T11:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodColombia,
      cantidad: 3,
      precioUnitario: 1400,
      estado: 'listo',
      creadoEnIso: '2031-07-10T12:00:00-03:00',
    });

    // Pastelería (variedad = NULL) -> debe excluirse
    await insertarPedidoConItem(limpieza, {
      productoId: prodPasteleria,
      cantidad: 5,
      precioUnitario: 900,
      estado: 'entregado',
      creadoEnIso: '2031-07-10T12:30:00-03:00',
    });

    // Pedidos cancelados en mayúsculas y minúsculas -> deben excluirse
    await insertarPedidoConItem(limpieza, {
      productoId: prodBrasil,
      cantidad: 10,
      precioUnitario: 1000,
      estado: 'CANCELADO',
      creadoEnIso: '2031-07-10T13:00:00-03:00',
    });
    await insertarPedidoConItem(limpieza, {
      productoId: prodColombia,
      cantidad: 7,
      precioUnitario: 1400,
      estado: 'cancelado',
      creadoEnIso: '2031-07-10T14:00:00-03:00',
    });

    const despues: readonly FilaReporteOrigen[] = await reportePorOrigen();
    const mapaDespues = new Map<string, FilaReporteOrigen>(
      despues.map((fila: FilaReporteOrigen) => [fila.origen, fila])
    );

    // Orígenes en orden alfabético ascendente y sin orígenes sin ventas
    const origenes = despues.map((fila: FilaReporteOrigen) => fila.origen);
    expect(origenes).not.toContain('Kenia_Sin_Ventas_017');
    expect(origenes.indexOf('Brasil')).toBeGreaterThanOrEqual(0);
    expect(origenes.indexOf('Colombia')).toBeGreaterThan(origenes.indexOf('Brasil'));
    expect(origenes.indexOf('Etiopía')).toBeGreaterThan(origenes.indexOf('Colombia'));

    for (const fila of despues) {
      expect(typeof fila.origen).toBe('string');
      expect(Number.isInteger(fila.unidades)).toBe(true);
      expect(Number.isInteger(fila.facturado)).toBe(true);
    }

    const delta = (origen: string) => {
      const prev = mapaAntes.get(origen) ?? { unidades: 0, facturado: 0 };
      const curr = mapaDespues.get(origen) ?? { unidades: 0, facturado: 0 };
      return {
        unidades: curr.unidades - prev.unidades,
        facturado: curr.facturado - prev.facturado,
      };
    };

    expect(delta('Brasil')).toEqual({ unidades: 4, facturado: 4000 });
    expect(delta('Colombia')).toEqual({ unidades: 3, facturado: 4200 });
    expect(delta('Etiopía')).toEqual({ unidades: 2, facturado: 3600 });

    // En el rango exclusivo 2031-07-10 el resultado es exacto
    const soloDia = await reportePorOrigen('2031-07-10', '2031-07-10');
    expect(soloDia).toEqual([
      { origen: 'Brasil', unidades: 4, facturado: 4000 },
      { origen: 'Colombia', unidades: 3, facturado: 4200 },
      { origen: 'Etiopía', unidades: 2, facturado: 3600 },
    ]);
  });

  it('CA-4: tieneFirmaBinariaValida acepta magic bytes validos para PNG, JPEG, GIF, WEBP y PDF y rechaza firmas falsas', () => {
    const pngValido = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const jpegValido = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const gif87aValido = Buffer.from('GIF87a\x01\x00\x01\x00', 'ascii');
    const gif89aValido = Buffer.from('GIF89a\x01\x00\x01\x00', 'ascii');
    const webpValido = Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 ', 'ascii');
    const pdfValido = Buffer.from('%PDF-1.7\n%contenido', 'ascii');
    const scriptFalso = Buffer.from('<script>alert(1)</script>', 'utf8');

    expect(tieneFirmaBinariaValida('.png', pngValido)).toBe(true);
    expect(tieneFirmaBinariaValida('.jpg', jpegValido)).toBe(true);
    expect(tieneFirmaBinariaValida('.jpeg', jpegValido)).toBe(true);
    expect(tieneFirmaBinariaValida('.gif', gif87aValido)).toBe(true);
    expect(tieneFirmaBinariaValida('.gif', gif89aValido)).toBe(true);
    expect(tieneFirmaBinariaValida('.webp', webpValido)).toBe(true);
    expect(tieneFirmaBinariaValida('.pdf', pdfValido)).toBe(true);

    // Firmas falsas o incongruentes con la extensión
    expect(tieneFirmaBinariaValida('.png', scriptFalso)).toBe(false);
    expect(tieneFirmaBinariaValida('.jpg', pngValido)).toBe(false);
    expect(tieneFirmaBinariaValida('.jpeg', pdfValido)).toBe(false);
    expect(tieneFirmaBinariaValida('.gif', Buffer.from('GIF99a\x00', 'ascii'))).toBe(false);
    expect(tieneFirmaBinariaValida('.webp', Buffer.from('RIFF\x24\x00\x00\x00AVI LIST', 'ascii'))).toBe(false);
    expect(tieneFirmaBinariaValida('.pdf', pngValido)).toBe(false);

    // Buffers vacíos, truncados o extensiones no permitidas
    expect(tieneFirmaBinariaValida('.png', Buffer.alloc(0))).toBe(false);
    expect(tieneFirmaBinariaValida('.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(tieneFirmaBinariaValida('.jpg', Buffer.from([0xff, 0xd8]))).toBe(false);
    expect(tieneFirmaBinariaValida('.webp', Buffer.from('RIFF1234WEB', 'ascii'))).toBe(false);
    expect(tieneFirmaBinariaValida('.html', scriptFalso)).toBe(false);
  });

  it('CA-2: esquemaCambiarRol acepta IDs positivos validos y rechaza IDs no numericos, cero, negativos o fuera de rango', () => {
    expect(adminResolvers.Query).toBeDefined();
    expect(adminResolvers.Mutation).toBeDefined();
    expect(MAX_ID_POSTGRES).toBe(2147483647);
    expect(MENSAJE_USUARIO_ID_INVALIDO).toBe('El identificador de usuario es inválido.');
    expect(MENSAJE_AUTOCAMBIO_ROL).toBe('No podés modificar tu propio rol.');
    expect(MENSAJE_USUARIO_NO_ENCONTRADO).toBe('El usuario solicitado no existe.');
    expect(MENSAJE_ROL_INVALIDO).toBe('El rol indicado no es válido.');

    expect(validarConZod(esquemaCambiarRol, { usuarioId: '1', rol: 'ADMIN' })).toEqual({
      usuarioId: '1',
      rol: 'ADMIN',
    });
    expect(validarConZod(esquemaCambiarRol, { usuarioId: '42', rol: 'MOZO' })).toEqual({
      usuarioId: '42',
      rol: 'MOZO',
    });
    expect(
      validarConZod(esquemaCambiarRol, { usuarioId: String(MAX_ID_POSTGRES), rol: 'BARISTA' })
    ).toEqual({
      usuarioId: String(MAX_ID_POSTGRES),
      rol: 'BARISTA',
    });

    const idsInvalidos = ['abc', '0', '-1', '1.5', '', '01', ' 1', '1 ', '+1', '2147483648'];
    for (const usuarioId of idsInvalidos) {
      const error = capturarErrorGraphQL(() =>
        validarConZod(esquemaCambiarRol, { usuarioId, rol: 'CLIENTE' })
      );
      expect(error.extensions.code).toBe('BAD_USER_INPUT');
      expect(error.message).toBe(MENSAJE_USUARIO_ID_INVALIDO);
      if (usuarioId.trim().length > 0) {
        expect(error.message).not.toContain(usuarioId);
      }
    }

    const errorRol = capturarErrorGraphQL(() =>
      validarConZod(esquemaCambiarRol, { usuarioId: '2', rol: 'SUPERADMIN' })
    );
    expect(errorRol.extensions.code).toBe('BAD_USER_INPUT');
    expect(errorRol.message).toBe(MENSAJE_ROL_INVALIDO);
  });

  it('CA-3: esquemaProbarConexion acepta solo la lista blanca exacta sin trim ni cambio de mayusculas', () => {
    for (const host of HOSTS_PERMITIDOS) {
      expect(validarConZod(esquemaProbarConexion, { host })).toEqual({ host });
    }

    const hostsInvalidos = [
      '127.0.0.1; whoami',
      '127.0.0.1 && id',
      'evil.com',
      ' 127.0.0.1',
      '127.0.0.1 ',
      'LOCALHOST',
      'Localhost',
      '',
    ];

    for (const host of hostsInvalidos) {
      const error = capturarErrorGraphQL(() => validarConZod(esquemaProbarConexion, { host }));
      expect(error.extensions.code).toBe('BAD_USER_INPUT');
      expect(error.message).toBe(MENSAJE_HOST_NO_PERMITIDO);
      if (host.trim().length > 0) {
        expect(error.message).not.toContain(host);
      }
    }
  });

  it('CA-8: esquemaReportePorOrigen rechaza formato invalido, fecha inexistente y desde posterior a hasta', () => {
    expect(validarConZod(esquemaReportePorOrigen, {})).toEqual({
      desde: undefined,
      hasta: undefined,
    });
    expect(validarConZod(esquemaReportePorOrigen, { desde: null, hasta: null })).toEqual({
      desde: undefined,
      hasta: undefined,
    });
    expect(validarConZod(esquemaReportePorOrigen, { desde: '2031-06-15', hasta: null })).toEqual({
      desde: '2031-06-15',
      hasta: undefined,
    });
    expect(
      validarConZod(esquemaReportePorOrigen, { desde: '2031-06-10', hasta: '2031-06-20' })
    ).toEqual({
      desde: '2031-06-10',
      hasta: '2031-06-20',
    });

    const formatosInvalidos = ['', ' 2031-06-15 ', '15/06/2031', '2031-6-5'];
    for (const fecha of formatosInvalidos) {
      const error = capturarErrorGraphQL(() =>
        validarConZod(esquemaReportePorOrigen, { desde: fecha })
      );
      expect(error.extensions.code).toBe('BAD_USER_INPUT');
      expect(error.message).toBe(MENSAJE_FECHA_FORMATO);
      if (fecha.trim().length > 0) {
        expect(error.message).not.toContain(fecha);
      }
    }

    const fechasInexistentes = ['2026-02-30', '2026-04-31'];
    for (const fecha of fechasInexistentes) {
      const error = capturarErrorGraphQL(() =>
        validarConZod(esquemaReportePorOrigen, { hasta: fecha })
      );
      expect(error.extensions.code).toBe('BAD_USER_INPUT');
      expect(error.message).toBe(MENSAJE_FECHA_INEXISTENTE);
      expect(error.message).not.toContain(fecha);
    }

    const errorRango = capturarErrorGraphQL(() =>
      validarConZod(esquemaReportePorOrigen, { desde: '2031-06-20', hasta: '2031-06-10' })
    );
    expect(errorRango.extensions.code).toBe('BAD_USER_INPUT');
    expect(errorRango.message).toBe(MENSAJE_RANGO_FECHAS);
  });
});
