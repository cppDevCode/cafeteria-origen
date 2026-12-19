import path from 'path';
import express from 'express';
import helmet from 'helmet';
import config from './config';
import {
  LIMITE_BODY_GRAPHQL,
  manejarErrorTamanoGraphQL,
  protegerCsrfGraphQL,
  rechazarBatchingHttp,
  rechazarMutacionesPorGet,
} from './graphql/seguridad';
import { crearMiddlewareGraphQL } from './graphql/servidor';
import { obtenerTokenCsrf } from './middleware/csrf';
import { rutaNoEncontrada, manejadorErrores } from './middleware/errores';
import adminRoutes from './routes/admin.routes';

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
  express.json({ limit: LIMITE_BODY_GRAPHQL }),
  manejarErrorTamanoGraphQL,
  rechazarBatchingHttp,
  crearMiddlewareGraphQL()
);

// --- Excepciones REST permanentes (healthcheck Docker, CSRF e imágenes) -----
app.get('/api/csrf-token', obtenerTokenCsrf);

app.get('/api/salud', (_req, res) => {
  res.json({ ok: true, servicio: 'cafeteria-origen', hora: new Date().toISOString() });
});

app.use('/api/admin', adminRoutes);

app.use('/api', rutaNoEncontrada);

app.use(manejadorErrores);

export default app;
