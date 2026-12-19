import express from 'express';
import fs from 'fs';
import path from 'path';

import config from '../config';
import { requiereSesion, requiereRol } from '../middleware/auth';
import { validarCsrf } from '../middleware/csrf';

const router = express.Router();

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
router.post(
  '/imagenes',
  validarCsrf,
  requiereSesion,
  requiereRol('admin'),
  express.json({ limit: '8mb' }),
  validarFirmaImagen,
  manejarSubidaArchivo
);

export default router;