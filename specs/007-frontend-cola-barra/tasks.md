# Tareas 007 — Pantalla Cola de la Barra (`barra.html`) y Entorno Test (`resetear` / `sembrar`)

Convención de tests: cada `it()` referencia explícitamente el criterio `CA-N:` de `specs/007-frontend-cola-barra/spec.md`.

- [ ] **T-1: Soporte de reseteo en memoria (`src/db.ts`), guard de entorno test (`src/graphql/seguridad.ts`) y servicio `src/services/test-entorno.service.ts`**
  - **Archivos:** `src/db.ts`, `src/graphql/seguridad.ts`, `src/services/test-entorno.service.ts`.
  - **Tests (`tests/graphql/007-frontend-cola-barra.unit.test.ts`):**
    - `'CA-3: esEntornoTest identifica estrictamente NODE_ENV=test y rechaza development o production'`
    - `'CA-3: resetearEntornoTest y sembrarEntornoTest dejan 5 usuarios, 18 productos activos, 10 mesas id=numero y 0 pedidos usando SQL parametrizado'`

- [ ] **T-2: Resolvers condicionales `resetear` / `sembrar` (`test.resolvers.ts`) y aislamiento en `src/graphql/servidor.ts`**
  - **Archivos:** `src/graphql/resolvers/test.resolvers.ts`, `src/graphql/servidor.ts` (sin modificar `src/graphql/schema.graphql`).
  - **Tests (`tests/graphql/007-frontend-cola-barra.resolver.test.ts`):**
    - `'CA-3: mutaciones resetear y sembrar operan en NODE_ENV=test y limpian sesiones y rate-limit'`
    - `'CA-3: testResolvers rechaza invocacion directa fuera de NODE_ENV=test con FORBIDDEN'`
  - **Tests (`tests/graphql/007-seguridad-entorno-test.http.test.ts`):**
    - `'CA-3: POST /graphql en production y development no expone resetear ni sembrar en esquema ni introspeccion'`
    - `'CA-3: alternar NODE_ENV entre test, development y production mantiene instancias Apollo aisladas'`

- [ ] **T-3: Vista `src/public/barra.html`, estilos en `src/public/css/styles.css` y módulo `src/public/js/barra.js`**
  - **Archivos:** `src/public/barra.html`, `src/public/js/barra.js`, `src/public/css/styles.css`, `tests/types/public-js.d.ts`.
  - **Tests (`tests/graphql/007-frontend-cola-barra.unit.test.ts`):**
    - `'CA-1: ColaDeLaBarra es una unica consulta nombrada con seleccion minima y cumple limites AST (alias, profundidad y costo)'`
    - `'CA-1: formatearDestinoPedido muestra Mesa N o Barra cuando mesa es null y helpers de rol reflejan RBAC'`
    - `'CA-4: graphql.js sigue siendo el unico modulo con fetch y barra.js/barra.html no usan innerHTML, outerHTML, document.write ni scripts inline'`

- [ ] **T-4: Controladores de `barra.js` (carga única, avance de estado, resiliencia y refresco cada 10s)**
  - **Archivos:** `src/public/js/barra.js`.
  - **Tests (`tests/graphql/007-frontend-cola-barra.resolver.test.ts`):**
    - `'CA-1: cargarColaConCliente consulta PENDIENTE y EN_PREPARACION en una sola llamada con consultar()'`
    - `'CA-2: avanzarEstadoConCliente ejecuta CambiarEstadoPedido hasta LISTO, registra listos recientes y refresca la cola'`
    - `'CA-2: ante error en CambiarEstadoPedido o ColaDeLaBarra muestra errors[0].message con textContent y conserva la cola'`
    - `'CA-2: iniciarRefrescoAutomatico programa polling cada 10000 ms sin solapar ejecuciones y se detiene al cerrar sesion'`

- [ ] **T-5: Integración HTTP real sobre Express (`GET /barra.html`, `GET /js/barra.js`, `POST /graphql` con `resetear`/`sembrar`/`ColaDeLaBarra`/`CambiarEstadoPedido`)**
  - **Archivos:** `tests/graphql/007-frontend-cola-barra.http.test.ts`.
  - **Tests:**
    - `'CA-4: Express sirve barra.html (module sin inline) y js/barra.js con HTTP 200'`
    - `'CA-1: POST /graphql con sesion BARISTA ejecuta ColaDeLaBarra devolviendo pedidos de mesa y Barra'`
    - `'CA-2: flujo HTTP resetear -> sembrar -> crearPedido -> ColaDeLaBarra -> CambiarEstadoPedido hasta LISTO'`
    - `'CA-4: acceso de CLIENTE o anonimo en ColaDeLaBarra y CambiarEstadoPedido responde FORBIDDEN / UNAUTHENTICATED'`

- [ ] **T-6: Verificación integral de calidad, tipos, suites y seguridad (`CA-5`)**
  - **Comandos:** `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security`.
