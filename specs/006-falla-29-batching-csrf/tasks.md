# Tareas 006 — Falla #29: Bloqueo de Batching HTTP y Prevención CSRF en GraphQL (Falla #8 TP4)

Cada tarea indica los archivos involucrados y el test automatizado exacto que verifica sus criterios de aceptación (`CA-1` a `CA-6`).

- [ ] **T-1: Implementar helpers puros MIME/CSRF, middlewares `protegerCsrfGraphQL` y `rechazarBatchingHttp`, y normalización en `formatearErrorGraphQL`**
  - **Archivos:** `src/graphql/seguridad.ts`.
  - **Tests que la cubren (`tests/graphql/006-falla-29-batching-csrf.unit.test.ts`):**
    - `'CA-1: rechazarBatchingHttp bloquea cuerpos Array con HTTP 400 BAD_USER_INPUT y deja pasar objetos JSON'`
    - `'CA-2: protegerCsrfGraphQL bloquea POST con Content-Type simple o ausente sin cabecera de preflight con HTTP 400 BAD_REQUEST'`
    - `'CA-5: protegerCsrfGraphQL exige application/json en POST incluso con cabecera de preflight y permite GET'`
    - `'CA-3: formatearErrorGraphQL traduce errores nativos de batching y CSRF al castellano sin stacktrace'`

- [ ] **T-2: Declarar `allowBatchedHttpRequests: false` junto a `csrfPrevention: true` en `crearServidorApollo`**
  - **Archivos:** `src/graphql/servidor.ts`.
  - **Tests que la cubren (`tests/graphql/006-falla-29-batching-csrf.resolver.test.ts`):**
    - `'CA-4: executeHTTPGraphQLRequest rechaza arreglos de operaciones (batching) con BAD_USER_INPUT sin ejecutar resolvers'`
    - `'CA-4: executeHTTPGraphQLRequest bloquea POST text/plain y GET sin preflight mediante csrfPrevention con BAD_REQUEST'`
    - `'CA-5: executeHTTPGraphQLRequest ejecuta operaciones individuales con application/json o GET con Apollo-Require-Preflight'`

- [ ] **T-3: Integrar el pipeline defensivo completo de `/graphql` en `src/app.ts`**
  - **Archivos:** `src/app.ts`.
  - **Tests que la cubren (`tests/graphql/006-falla-29-batching-csrf.http.test.ts`):**
    - `'CA-1: POST /graphql rechaza lotes JSON de 2, 10, 500 o 0 operaciones con HTTP 400 BAD_USER_INPUT sin ejecutar resolvers'`
    - `'CA-2: POST /graphql rechaza mutaciones con sesion sid activa cuando llegan con text/plain, form-urlencoded, multipart o sin Content-Type sin responder HTTP 500'`
    - `'CA-3: GET /graphql con query sin cabecera de preflight es bloqueado por csrfPrevention con HTTP 400 BAD_REQUEST'`
    - `'CA-5: POST /graphql con application/json y GET con Apollo-Require-Preflight responden 200; POST text/plain con preflight responde 400 sin HTTP 500'`

- [ ] **T-4: Verificación integral de calidad, seguridad y coexistencia (`CA-6`)**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.

---

## Tabla de Equivalencias para Limpieza en Rama `020` (`feat/020-falla-32-tamano-y-limpieza-rest`)

| Test / Control del TP4 (conservado hasta rama `020`) | Cobertura equivalente migrada a `/graphql` en `006` |
|---|---|
| `tests/seguridad.test.ts` (`Seguridad · CSRF`) — bloqueo de peticiones mutantes sin protección anti-CSRF | **CA-2**, **CA-3**, **CA-4** y **CA-5** en `006-falla-29-batching-csrf.{unit,resolver,http}.test.ts` (conservando token anti-CSRF REST únicamente para `POST /api/admin/imagenes`) |
| Controles `CSRF-01`..`CSRF-04` en `scripts/check-security.ts` | `csrfPrevention: true`, `protegerCsrfGraphQL`, `rechazarMutacionesPorGet` y cookie `sameSite: 'lax'` en `src/graphql/` + `src/middleware/sesion.ts` |
