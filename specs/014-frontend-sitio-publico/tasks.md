# Tareas 014 — Frontend Sitio Público (`graphql.js` + `index.html` / `app.js`)

Convención de tests: cada `it()` lleva el prefijo `CA-N:` de `spec.md`.

- [ ] **T-1: Módulo cliente único `src/public/js/graphql.js` y declaraciones de tipos para tests**
  - **Archivos:** `src/public/js/graphql.js`, `tests/types/public-js.d.ts`.
  - **Tests (`tests/graphql/014-frontend-sitio-publico.unit.test.ts`):**
    - `'CA-1: consultar envia POST /graphql con Content-Type application/json y devuelve data'`
    - `'CA-1: consultar lanza ErrorGraphQL con errors[0].message y code aun cuando HTTP es 200'`
    - `'CA-1: consultar lanza ErrorGraphQL ante error HTTP 500 o fallo de red'`
    - `'CA-1: subirImagenAdmin solicita CSRF si existe y envia POST /api/admin/imagenes'`

- [ ] **T-2: Migración de `src/public/index.html` y `src/public/js/app.js` a GraphQL**
  - **Archivos:** `src/public/index.html`, `src/public/js/app.js`.
  - **Tests (`tests/graphql/014-frontend-sitio-publico.unit.test.ts`):**
    - `'CA-2: ListarProductosMenu es una operacion nombrada que usa variables sin interpolacion y no pide gramosCafe'`
    - `'CA-6: graphql.js es el unico archivo con fetch y ni graphql.js ni app.js usan innerHTML, outerHTML ni document.write'`

- [ ] **T-3: Flujos de UI de `app.js` (resiliencia del carrito, confirmación de pedido y reseñas)**
  - **Tests (`tests/graphql/014-frontend-sitio-publico.resolver.test.ts`):**
    - `'CA-3: ante error en CrearPedido (HTTP 200 con errors) muestra errors[0].message con textContent y conserva el carrito intacto'`
    - `'CA-3: ante error de red en CrearPedido muestra mensaje de error con textContent y conserva el carrito'`
    - `'CA-4: ante CrearPedido exitoso con mesa y para retirar en barra muestra confirmacion PENDIENTE y vacia el carrito'`
    - `'CA-5: ante error en CrearResena muestra errors[0].message con textContent sin resetear el formulario'`

- [ ] **T-4: Integración HTTP real contra Express + `POST /graphql` + activos estáticos**
  - **Tests (`tests/graphql/014-frontend-sitio-publico.http.test.ts`):**
    - `'CA-6: Express sirve index.html (con script type module sin inline), graphql.js y app.js con HTTP 200'`
    - `'CA-2: consultar(QUERY_LISTAR_PRODUCTOS_MENU) contra POST /graphql devuelve menu filtrado sin gramosCafe'`
    - `'CA-4: consultar(MUTATION_CREAR_PEDIDO) y ConsultarPedido funcionan contra POST /graphql con mesa 4 y total 17220'`
    - `'CA-3: consultar(MUTATION_CREAR_PEDIDO) con cantidad invalida lanza ErrorGraphQL pese a HTTP 200'`
    - `'CA-5: consultar(QUERY_LISTAR_RESENAS) y MUTATION_CREAR_RESENA rechazan anonimo con UNAUTHENTICATED'`

- [ ] **T-5: Verificación integral de calidad y seguridad**
  - `npm run codegen`, `npm run typecheck`, `npm test`, `npm run test:rest`, `npm run test:seguridad`, `npm run check:security` en verde.
