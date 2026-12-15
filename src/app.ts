import path from 'path';
import express from 'express';
import helmet from 'helmet';
import config from './config';
import {
  protegerCsrfGraphQL,
  rechazarBatchingHttp,
  rechazarMutacionesPorGet,
} from './graphql/seguridad';
import { crearMiddlewareGraphQL } from './graphql/servidor';
import { validarCsrf, obtenerTokenCsrf } from './middleware/csrf';
import { rutaNoEncontrada, manejadorErrores } from './middleware/errores';
import adminRoutes from './routes/admin.routes';
import authRoutes from './routes/auth.routes';
import comentariosRoutes from './routes/comentarios.routes';
import pedidosRoutes from './routes/pedidos.routes';
import productosRoutes from './routes/productos.routes';
import reportesRoutes from './routes/reportes.routes';

const app = express();

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
  })
);

// Archivos subidos por el panel de administración y sitio web estático.
app.use('/uploads', express.static(config.uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

// --- Endpoint único GraphQL (POST /graphql con csrfPrevention de Apollo) ----
app.use(
  '/graphql',
  rechazarMutacionesPorGet,
  protegerCsrfGraphQL,
  express.json({ limit: '100kb' }),
  rechazarBatchingHttp,
  crearMiddlewareGraphQL()
);

// --- Rutas REST y salud (transición hacia GraphQL + healthcheck Docker) -----
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/api/csrf-token', obtenerTokenCsrf);
app.use(validarCsrf);

app.get('/api/salud', (_req, res) => {
  res.json({ ok: true, servicio: 'cafeteria-origen', hora: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/productos', productosRoutes);
app.use('/api/pedidos', pedidosRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/comentarios', comentariosRoutes);
app.use('/api/admin', adminRoutes);

app.use('/api', rutaNoEncontrada);

app.use(manejadorErrores);

export default app;
