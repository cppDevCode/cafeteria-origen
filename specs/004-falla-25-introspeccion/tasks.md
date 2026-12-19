# Tareas 004 — Falla #25: Introspección y Exploradores Interactivos Deshabilitados en Producción

Cada tarea indica los archivos involucrados y el test automatizado exacto que verifica sus criterios de aceptación (`CA-1` a `CA-6`).

- [ ] **T-1: Implementar `esEntornoProduccion` y normalización en castellano de `INTROSPECTION_DISABLED` en `seguridad.ts`**
  - **Archivos:** `src/graphql/seguridad.ts`.
  - **Tests que la cubren (`tests/graphql/004-falla-25-introspeccion.unit.test.ts`):**
    - `'CA-1: esEntornoProduccion identifica estrictamente production frente a development, test o indefinido'`
    - `'CA-1: formatearErrorGraphQL traduce INTROSPECTION_DISABLED al castellano sin filtrar Apollo Server ni stacktrace'`

- [ ] **T-2: Configurar `introspection` condicional y `ApolloServerPluginLandingPageDisabled` en `crearServidorApollo`**
  - **Archivos:** `src/graphql/servidor.ts`.
  - **Tests que la cubren (`tests/graphql/004-falla-25-introspeccion.resolver.test.ts`):**
    - `'CA-1: executeOperation en production rechaza __schema directo o con alias con GRAPHQL_VALIDATION_FAILED'`
    - `'CA-2: executeOperation en production rechaza __type con GRAPHQL_VALIDATION_FAILED'`
    - `'CA-4: executeOperation en production permite consultas de negocio y metacampo __typename'`
    - `'CA-5: executeOperation en development y test permite introspeccion de __schema y __type'`

- [ ] **T-3: Aislar instancia HTTP productiva en `crearMiddlewareGraphQL` y verificar ausencia de Sandbox HTML**
  - **Archivos:** `src/graphql/servidor.ts`.
  - **Tests que la cubren (`tests/graphql/004-falla-25-introspeccion.http.test.ts`):**
    - `'CA-1: POST /graphql en production bloquea __schema incluso para sesion ADMIN y sin filtrar motor en ingles'`
    - `'CA-2: POST /graphql en production bloquea __type sobre tipos sensibles como Mutation y Usuario'`
    - `'CA-3: GET /graphql con Accept text/html en production no entrega Apollo Sandbox ni Playground HTML'`
    - `'CA-4: POST /graphql en production resuelve operaciones normales con __typename'`
    - `'CA-5: POST /graphql en test y development permite consultar __schema y __type'`

- [ ] **T-4: Integrar suites de seguridad GraphQL (`*seguridad*` y `*falla-*`) en `npm run test:seguridad`**
  - **Archivos:** `vitest.seguridad.config.ts`, `package.json`.
  - **Verificación (`CA-6`):** `npm run test:seguridad` ejecuta tanto la batería OWASP heredada como `002-seguridad-login.http.test.ts` y `004-falla-25-introspeccion.*.test.ts` en verde.

- [ ] **T-5: Verificación integral de calidad y seguridad estática**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.
