# Plan Técnico 006 — Falla #29: Bloqueo de Batching HTTP y Prevención CSRF en GraphQL (Falla #8 TP4)

## 1. Decisiones de Arquitectura

### 1.1 Constantes, helpers puros y middlewares HTTP en `src/graphql/seguridad.ts`

Se agregan en `src/graphql/seguridad.ts` las constantes y funciones puras necesarias para validar contenido, preflight anti-CSRF y batching HTTP antes de invocar resolvers:

- **Constantes exportadas:**
  - `CABECERAS_PREFLIGHT_CSRF: readonly string[] = ['apollo-require-preflight', 'x-apollo-operation-name']`
  - `MENSAJE_BATCHING_DESHABILITADO = 'El envío de operaciones en lote (batching HTTP) está deshabilitado.'`
  - `MENSAJE_CSRF_BLOQUEADO = 'Operación bloqueada por protección anti-CSRF. Utilizá Content-Type: application/json o una cabecera de preflight permitida.'`
  - `MENSAJE_CONTENIDO_JSON_REQUERIDO = 'Las peticiones POST a /graphql requieren Content-Type: application/json.'`
- **Helpers puros de inspección HTTP:**
  - `extraerEsenciaMime(contentType?: string): string | null` — normaliza a minúsculas y descarta parámetros (`; charset=utf-8`), devolviendo la esencia MIME o `null` si está ausente o vacía.
  - `tieneCabeceraPreflightCsrf(headers: Readonly<Record<string, string | string[] | undefined>>): boolean` — verifica de forma insensible a mayúsculas si existe al menos una cabecera de `CABECERAS_PREFLIGHT_CSRF` con valor no vacío (incluyendo arreglos de cabeceras).
  - `esContentTypeSimpleSinPreflight(contentType?: string): boolean` — devuelve `true` cuando el `Content-Type` falta, es inválido o su esencia pertenece a `['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data']`.
- **Middlewares Express para `/graphql`:**
  - `protegerCsrfGraphQL(req: Request, res: Response, next: NextFunction): void` — aplicado a peticiones `POST` (las `GET` mantienen la ruta hacia `ApolloServer.preventCsrf` y la negociación de `Accept: text/html` de Sandbox en desarrollo):
    1. Si `esContentTypeSimpleSinPreflight(req.headers['content-type'])`:
       - Si **no** posee `tieneCabeceraPreflightCsrf(req.headers)`, responde HTTP `400` con `{ data: null, errors: [{ message: MENSAJE_CSRF_BLOQUEADO, extensions: { code: 'BAD_REQUEST' } }] }`.
       - Si posee cabecera de preflight pero el `Content-Type` no es JSON (`application/json` ni `application/*+json`), responde HTTP `400` con `{ data: null, errors: [{ message: MENSAJE_CONTENIDO_JSON_REQUERIDO, extensions: { code: 'BAD_REQUEST' } }] }`, evitando que `expressMiddleware` devuelva HTTP `500` por `req.body === undefined`.
  - `rechazarBatchingHttp(req: Request, res: Response, next: NextFunction): void` — si `req.method.toUpperCase() === 'POST'` y `Array.isArray(req.body)`, responde inmediatamente HTTP `400` con `{ data: null, errors: [{ message: MENSAJE_BATCHING_DESHABILITADO, extensions: { code: 'BAD_USER_INPUT' } }] }` sin invocar `crearContexto` ni `ApolloServer`.

### 1.2 Normalización en castellano en `formatearErrorGraphQL` (`src/graphql/seguridad.ts`)

Para garantizar defensa en profundidad cuando Apollo Server 4 rechaza directamente una petición vía `executeHTTPGraphQLRequest` (tanto por `allowBatchedHttpRequests: false` como por `csrfPrevention: true` en `GET` o `POST`):

- Si `formattedError.message === 'Operation batching disabled.'` (o `formattedError.message === 'No operations found in request.'`): devuelve `message: MENSAJE_BATCHING_DESHABILITADO` y `extensions: { code: 'BAD_USER_INPUT' }`.
- Si `formattedError.message.includes('Cross-Site Request Forgery (CSRF)')`: devuelve `message: MENSAJE_CSRF_BLOQUEADO` y `extensions: { code: 'BAD_REQUEST' }`.
- Se conservan intactos los comportamientos previos de `formatearErrorGraphQL` (`INTROSPECTION_DISABLED`, puente `codigoSeguridad`, códigos controlados del dominio, eliminación de `stacktrace` y enmascaramiento de `INTERNAL_SERVER_ERROR`).

### 1.3 Configuración explícita en `src/graphql/servidor.ts` y orden del pipeline en `src/app.ts`

- **`src/graphql/servidor.ts` (`crearServidorApollo`):**
  - Se declara explícitamente `allowBatchedHttpRequests: false` junto a `csrfPrevention: true` en el constructor de `ApolloServer<ContextoGraphQL>`, documentando en código la mitigación de la Falla #29 y la Falla #8 TP4.
- **`src/app.ts` (orden exacto del pipeline `/graphql`):**
  ```ts
  app.use(
    '/graphql',
    rechazarMutacionesPorGet,
    protegerCsrfGraphQL,
    express.json({ limit: '100kb' }),
    rechazarBatchingHttp,
    crearMiddlewareGraphQL()
  );
  ```
  - **Justificación del orden:**
    1. `rechazarMutacionesPorGet` mantiene el rechazo HTTP `405` de `001` (`CA-2`) para mutaciones por `GET`.
    2. `protegerCsrfGraphQL` actúa antes de `express.json()` y antes de `expressMiddleware()`, impidiendo ataques CSRF simples por `POST` y evitando el HTTP `500` cuando `req.body` queda vacío.
    3. `express.json({ limit: '100kb' })` parsea únicamente payloads JSON dentro del límite de tamaño.
    4. `rechazarBatchingHttp` intercepta cuerpos `Array` inmediatamente tras el parseo JSON antes de `crearContexto` y `ApolloServer`.
    5. `crearMiddlewareGraphQL()` ejecuta `preventCsrf` en `GET /graphql?query=...` (respetando `Accept: text/html` de Sandbox en dev y su bloqueo en prod por `004`) y delega `allowBatchedHttpRequests: false` como segunda línea de defensa.

### 1.4 Coexistencia con suites REST y `check:security` hasta rama `020`

- Se conservan intactos `validarCsrf`, `/api/csrf-token`, `src/routes/*.routes.ts` y `tests/seguridad.test.ts` (sección `Seguridad · CSRF`) hasta la limpieza planificada en `feat/020-falla-32-tamano-y-limpieza-rest`.
- `npm run check:security` conserva los `37/37` controles críticos aprobados sin requerir modificaciones en `scripts/check-security.ts` en esta rama.
- Las tres suites nuevas (`tests/graphql/006-falla-29-batching-csrf.{unit,resolver,http}.test.ts`) quedan cubiertas automáticamente por `vitest.seguridad.config.ts` al ejecutarse `npm test` y `npm run test:seguridad`.

---

## 2. Archivos a Crear o Modificar

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `src/graphql/seguridad.ts` | Modificar | Exportar constantes/helpers puros MIME y CSRF, middlewares `protegerCsrfGraphQL` y `rechazarBatchingHttp`, y normalización en `formatearErrorGraphQL`. |
| `src/graphql/servidor.ts` | Modificar | Declarar explícitamente `allowBatchedHttpRequests: false` junto a `csrfPrevention: true` en `crearServidorApollo`. |
| `src/app.ts` | Modificar | Registrar `protegerCsrfGraphQL` y `rechazarBatchingHttp` en el orden exacto del pipeline de `/graphql`. |
| `tests/graphql/006-falla-29-batching-csrf.unit.test.ts` | Crear | Tests unitarios puros de `extraerEsenciaMime`, `tieneCabeceraPreflightCsrf`, `esContentTypeSimpleSinPreflight`, middlewares Express y `formatearErrorGraphQL`. |
| `tests/graphql/006-falla-29-batching-csrf.resolver.test.ts` | Crear | Tests directos sobre `crearServidorApollo().executeHTTPGraphQLRequest` verificando `allowBatchedHttpRequests: false` y `csrfPrevention: true` en defensa en profundidad. |
| `tests/graphql/006-falla-29-batching-csrf.http.test.ts` | Crear | Tests de integración HTTP (`supertest`) sobre `app`: batching (2, 10, 500, 0), CSRF `POST` simple con `sid` válida, CSRF `GET` sin preflight, operaciones legítimas y `POST` no-JSON con preflight sin HTTP `500`. |

---

## 3. Controles de Seguridad Verificados

| Riesgo / Falla | Mitigación en `006` | Verificación |
|---|---|---|
| **Falla #29 — Batching HTTP sin límite** | `rechazarBatchingHttp` en Express + `allowBatchedHttpRequests: false` en `ApolloServer`. | `CA-1`, `CA-4` en `npm test` y `npm run test:seguridad`. |
| **Falla #8 TP4 — CSRF `POST` simple cross-site** | `protegerCsrfGraphQL` antes de `express.json()` + `csrfPrevention: true` en `ApolloServer`. | `CA-2`, `CA-4`, `CA-5` en `npm test` y `npm run test:seguridad`. |
| **Falla #8 TP4 — CSRF `GET` sin preflight** | `csrfPrevention: true` en `ApolloServer` + normalización en castellano en `formatearErrorGraphQL`. | `CA-3`, `CA-4`, `CA-5` en `006-falla-29-batching-csrf.{resolver,http}.test.ts`. |
| **Fuga HTTP 500 de `expressMiddleware` ante `POST` no-JSON** | Validación explícita de `Content-Type` JSON en `protegerCsrfGraphQL` antes de `expressMiddleware`. | `CA-2`, `CA-5` en `006-falla-29-batching-csrf.http.test.ts`. |
| **Integridad estática OWASP TP4** | Coexistencia preservada con `validarCsrf` REST y cumplimiento estático en `src/graphql/`. | `npm run check:security` (`37/37` controles críticos). |
