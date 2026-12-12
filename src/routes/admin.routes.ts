import express from 'express';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';

import config from '../config';
import * as catalogo from '../services/catalogo.service';
import * as usuarios from '../services/usuarios.service';
import { requiereSesion, requiereRol } from '../middleware/auth';
import type { Rol, Usuario } from '../tipos';

const router = express.Router();

const ROLES_PERMITIDOS: readonly Rol[] = ['admin', 'barista', 'mozo', 'cliente'];

// Exigimos sesión válida y rol administrador en todas las rutas del panel
router.use(requiereSesion);
router.use(requiereRol('admin'));

/** GET /api/admin/usuarios */
router.get('/usuarios', async (req, res, next) => {
  try {
    res.json({ usuarios: await usuarios.listar() });
  } catch (err) {
    next(err);
  }
});

/** PUT /api/admin/usuarios/:id */
router.put('/usuarios/:id', async (req, res, next) => {
  try {
    const { username, nombre, rol, password } = req.body || {};
    const cambios: Partial<Usuario> = {};

    if (username !== undefined) cambios.username = username;
    if (nombre !== undefined) cambios.nombre = nombre;
    if (password !== undefined) cambios.password = password;

    // Verificar explícitamente el rol de quien solicita antes de modificar el campo "rol"
    if (rol !== undefined) {
      if (!req.usuario || req.usuario.rol !== 'admin') {
        return res.status(403).json({ error: 'No tenés permiso para cambiar roles.' });
      }
      if (typeof rol !== 'string' || !ROLES_PERMITIDOS.includes(rol as Rol)) {
        return res.status(400).json({ error: 'Rol no permitido.' });
      }
      cambios.rol = rol as Rol;
    }

    const usuario = await usuarios.actualizar(req.params.id, cambios);

    if (!usuario) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    res.json(usuario);
  } catch (err) {
    next(err);
  }
});

/** POST /api/admin/productos */
router.post('/productos', async (req, res, next) => {
  try {
    const producto = await catalogo.crear(req.body || {});
    res.status(201).json(producto);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      return res.status(409).json({
        error: 'Ya existe un producto con ese nombre.',
      });
    }
    next(err);
  }
});

/** PUT /api/admin/productos/:id */
router.put('/productos/:id', async (req, res, next) => {
  try {
    const producto = await catalogo.actualizar(
      req.params.id,
      req.body || {}
    );

    if (!producto) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    res.json(producto);
  } catch (err) {
    next(err);
  }
});

/** DELETE /api/admin/productos/:id */
router.delete('/productos/:id', async (req, res, next) => {
  try {
    const producto = await catalogo.eliminar(req.params.id);

    if (!producto) {
      return res.status(404).json({ error: 'Producto no encontrado.' });
    }

    res.json(producto);
  } catch (err) {
    next(err);
  }
});

/** POST /api/admin/cambiar-contrasena */
router.post('/cambiar-contrasena', async (req, res, next) => {
  try {
    const { nueva } = req.body || {};

    if (!nueva) {
      return res.status(400).json({
        error: 'Falta la contraseña nueva.',
      });
    }

    const usuario = await usuarios.cambiarPassword(
      req.usuario!.id,
      nueva
    );

    res.json({ mensaje: 'Contraseña actualizada.', usuario });
  } catch (err) {
    next(err);
  }
});

/** POST /api/admin/probar-conexion */
router.post('/probar-conexion', (req, res) => {
  const { host } = req.body || {};

  const hostsPermitidos = ['127.0.0.1', 'localhost', 'google.com', '8.8.8.8'];
  if (!host || !hostsPermitidos.includes(host)) {
    return res.status(400).json({ error: 'Host no permitido' });
  }

  const comando = `ping -c 3 ${host}`;
  
  const proc = spawn('ping', ['-c', '3', host], { shell: false });
  let stdout = '';
  let stderr = '';

  proc.stdout.on('data', (data) => { stdout += data.toString(); });
  proc.stderr.on('data', (data) => { stderr += data.toString(); });

  proc.on('close', (code) => {
    res.json({
      comando,
      salida: stdout,
      error: stderr || (code !== 0 ? `El comando falló con código ${code}` : null),
    });
  });
});

const EXTENSIONES_PERMITIDAS: readonly string[] = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.pdf',
];
const REGEX_BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const FIRMA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FIRMA_JPEG = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * Comprueba los magic bytes del contenido decodificado contra la extensión declarada.
 */
export function tieneFirmaBinariaValida(extension: string, buffer: Buffer): boolean {
  const ext = extension.toLowerCase();

  if (ext === '.png') {
    return (
      buffer.length >= FIRMA_PNG.length &&
      buffer.subarray(0, FIRMA_PNG.length).equals(FIRMA_PNG)
    );
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return (
      buffer.length >= FIRMA_JPEG.length &&
      buffer.subarray(0, FIRMA_JPEG.length).equals(FIRMA_JPEG)
    );
  }
  if (ext === '.gif') {
    if (buffer.length < 6) return false;
    const prefijo = buffer.subarray(0, 6).toString('ascii');
    return prefijo === 'GIF87a' || prefijo === 'GIF89a';
  }
  if (ext === '.webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (ext === '.pdf') {
    return buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }

  return false;
}

const validarFirmaImagen: express.RequestHandler = (req, res, next) => {
  const { nombre, contenidoBase64 } = req.body || {};

  // Si falta algún campo o falla una validación previa del TP4, delegamos en manejarSubidaArchivo
  // para responder con los mensajes exactos y en el mismo orden.
  if (
    !nombre ||
    !contenidoBase64 ||
    typeof nombre !== 'string' ||
    path.basename(nombre) !== nombre ||
    nombre.includes('..')
  ) {
    return next();
  }

  const ext = path.extname(nombre).toLowerCase();
  if (!EXTENSIONES_PERMITIDAS.includes(ext)) {
    return next();
  }

  if (typeof contenidoBase64 !== 'string' || !REGEX_BASE64.test(contenidoBase64)) {
    return next();
  }

  const buffer = Buffer.from(contenidoBase64, 'base64');
  if (!tieneFirmaBinariaValida(ext, buffer)) {
    return res.status(400).json({
      error: 'El contenido del archivo no coincide con la extensión declarada.',
    });
  }

  next();
};

const manejarSubidaArchivo: express.RequestHandler = (req, res, next) => {
  try {
    const { nombre, contenidoBase64 } = req.body || {};

    if (!nombre || !contenidoBase64) {
      return res.status(400).json({
        error: 'Falta el archivo.',
      });
    }

    if (
      typeof nombre !== 'string' ||
      path.basename(nombre) !== nombre ||
      nombre.includes('..')
    ) {
      return res.status(400).json({
        error: 'Nombre de archivo inválido.',
      });
    }

    const ext = path.extname(nombre).toLowerCase();

    if (!['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf'].includes(ext)) {
      return res.status(400).json({
        error: 'Extensión no permitida.',
      });
    }

    if (
      typeof contenidoBase64 !== 'string' ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contenidoBase64)
    ) {
      return res.status(400).json({
        error: 'Contenido Base64 inválido.',
      });
    }

    const buffer = Buffer.from(contenidoBase64, 'base64');

    if (buffer.length > 5 * 1024 * 1024) {
      return res.status(400).json({
        error: 'Archivo demasiado grande.',
      });
    }

    fs.mkdirSync(config.uploadsDir, { recursive: true });

    const destino = path.join(config.uploadsDir, nombre);

    fs.writeFileSync(destino, buffer);

    res.json({
      mensaje: 'Archivo subido.',
      url: `/uploads/${nombre}`,
      bytes: buffer.length,
    });
  } catch (err) {
    next(err);
  }
};

/** POST /api/admin/imagenes */
router.post('/imagenes', express.json({ limit: '8mb' }), validarFirmaImagen, manejarSubidaArchivo);

/**
 * POST /api/admin/subir-archivo
 * @deprecated Reemplazado por `POST /api/admin/imagenes`; se retirará en la rama 020.
 */
router.post('/subir-archivo', express.json({ limit: '8mb' }), manejarSubidaArchivo);

export default router;